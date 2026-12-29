import { migrateContextNoteSettings } from "./services/settings-migration";
import type { TabListSort } from "./types/tab-search";
import type { UnsentDiscardDecision } from "./resolvers/unsent-discard";
import { retireClosedTabClient } from "./services/retire-live-session";
import { HelperConnectionStore } from "./services/helper-connection-store";
import { initLocale, t } from "./i18n";
import type { LanguageSetting } from "./i18n";
import {
	addIcon,
	Menu,
	MenuItem,
	Plugin,
	Platform,
	TFile,
	WorkspaceLeaf,
	Notice,
} from "obsidian";
import { ConfirmTrashChatsModal } from "./ui/ConfirmTrashChatsModal";
import { formatSize, tabSessionIds } from "./resolvers/session-retention";
import { mayOfferSettingsImport } from "./resolvers/settings-import-offer";
import {
	carryOverLegacyAutoAllow,
	globalAutoAllowFromAgentFlags,
	isAutoAllowOn,
	type AutoAllowLaunch,
} from "./resolvers/auto-allow";
import * as semver from "semver";
import {
	createWhatsNewForcedStore,
	type WhatsNewForcedStore,
} from "./whats-new/forced-store";
import { showWhatsNew } from "./whats-new/show-whats-new";
import { AGENT_CONSOLE_SVG } from "./ui/branding";
import { ChatView, VIEW_TYPE_CHAT } from "./ui/ChatView";
import { JUMP_TO_REPLY_START_EVENT } from "./ui/MessageList";
import {
	migrateLegacyChatViewType,
	LEGACY_CHAT_VIEW_TYPE,
} from "./services/migrate-legacy-view-type";
import { registerChatViewSafely } from "./services/register-chat-view";
import { runRegistrations } from "./services/run-registrations";
import {
	focusActiveTabComposer,
	scheduleComposerRefocus,
} from "./ui/composer-focus";
import { runChipCopy } from "./services/quick-prompt-chip-copy";
import { HOVER_LINK_SOURCE } from "./utils/link-leaf";
import type { ObsidianSystemPromptSettings } from "./utils/obsidian-system-prompt";
import { fetchJson } from "./services/net";
import { createPluginUpdateCheck } from "./services/plugin-update-check";
import type { PluginUpdateCache } from "./resolvers/update-check-decision";
import { ChatViewRegistry } from "./services/view-registry";
import {
	selectBroadcastPromptTargets,
	selectBroadcastSendTargets,
} from "./services/message-queue-logic";
import {
	createSettingsService,
	type SettingsService,
} from "./services/settings-service";
import { SessionStorage } from "./services/session-storage";
import {
	type ClosedLeafRecord,
	RECENTLY_CLOSED_CAP,
	popClosedTab,
	pushClosedTab,
} from "./services/recently-closed-stack";
import {
	createToggleRestore,
	type ToggleRestore,
} from "./services/toggle-restore";
import { AgentClientSettingTab } from "./ui/SettingsTab";
import { AcpClient } from "./acp/acp-client";
import { McpAuthManager } from "./services/mcp-auth-manager";
import { createKiroAskHintStore, type KiroAskHintStore } from "./services/kiro-ask-hint-store";
import {
	McpAuthSuggestModal,
	McpAuthReconnectModal,
} from "./ui/McpAuthModal";
import {
	DEFAULT_SETTINGS,
	applyFreshInstallDefaults,
	normalizeRawSettings,
} from "./services/settings-normalizer";
import {
	getAvailableAgentsFromSettings,
	buildAgentDetectionCandidates,
	isKiroLaunchAgent,
} from "./services/session-helpers";
import {
	DETECTION_MARKER_FILES,
	detectCliOnlyAgents,
	detectNodeAvailable,
	detectPathMissingAgents,
	detectReadyAgents,
	parseDetectionMarkers,
	resolveFirstRunDefaultAgent,
	type AgentCandidate,
	type DetectionMarkerFile,
	type DetectionMarkers,
	type FirstRunProbeAgent,
} from "./services/agent-detection";
import {
	type AgentSearchInputs,
	buildAgentSearchPath,
	resolveNodeDirectory,
} from "./utils/paths";
import {
	createFirstRunStore,
	type FirstRunSnapshot,
	type FirstRunStore,
} from "./services/first-run-store";
import type { PathMissingFact, SetupAction } from "./resolvers/first-run-card";
import { installAgent, type InstallResult } from "./services/agent-installer";
import { BUILTIN_AGENT_INSTALLS } from "./services/agent-packages";
import {
	BUILT_IN_AGENT_KEYS,
	type BuiltInAgentKey,
	builtInAgentIds,
	builtInAgentSettings,
} from "./services/builtin-agents";
import {
	AgentEnvVar,
	GeminiAgentSettings,
	ClaudeAgentSettings,
	CodexAgentSettings,
	CustomAgentSettings,
	KiroAgentSettings,
	OpenCodeAgentSettings,
	AntigravityAgentSettings,
} from "./types/agent";
import type {
	SavedSessionInfo,
	AgentSessionMetaCacheEntry,
	AgentCapabilityCacheEntry,
} from "./types/session";
import type { SessionListSource } from "./resolvers/session-history-view";
import type { PerLeafTabState } from "./types/tab";
import type { TitleStrategy } from "./types/title-strategy";
import { initializeLogger, getLogger } from "./utils/logger";
import {
	closeOpenMenus,
	registerOpenMenu,
	showMenuAtEvent,
} from "./utils/menu-registry";
import {
	closeAllNotifications,
	disposeNotifications,
	initNotifications,
	attachWindowCloseSweep,
	sweepOwnedNotificationsAtStartup,
	getRemoteNotificationStatics,
} from "./services/notification-registry";
import { ImportSettingsModal } from "./ui/ImportSettingsModal";
import { AgentPickerModal } from "./ui/AgentPickerModal";
import {
	QuickPromptLibrary,
	VaultQuickPromptSource,
	VaultQuickPromptWriter,
	createQuickPrompt,
	renamePromptLabel,
} from "./services/quick-prompts";
import {
	buildChipMenuItems,
	runCreateWithFolderGate,
	runUriFire,
	type QuickPromptMenuAction,
} from "./services/quick-prompts-logic";
import {
	QUICK_PROMPT_URI_ACTION,
	URI_PROMPTS_WAIT_MS,
	type UriRateLimitState,
} from "./utils/quick-prompt-uri";
import { CHAT_LINK_ACTION } from "./utils/chat-uri";
import {
	createChatLinkHandler,
	type ChatLinkFire,
} from "./services/chat-link-handler";
import type { ChatLinkRateLimitState } from "./types/chat-link";
import type { QuickPrompt } from "./types/quick-prompt";
import { RenamePromptModal } from "./ui/RenamePromptModal";
import { ChooseQuickPromptFolderModal } from "./ui/ChooseQuickPromptFolderModal";
import {
	computeStartChat,
	isChatCommandAvailable,
} from "./utils/command-palette";
import {
	createImportSources,
	firstDetectedSource,
} from "./services/import/registry";
import type { ImportSource } from "./services/import/ImportSource";
import { localDayStore } from "./services/local-day-store";
import { getFullWindowsPath } from "./utils/platform";
import type { SystemPromptStore } from "./services/system-prompt-store";

// Re-export for backward compatibility
export type { AgentEnvVar, CustomAgentSettings };

/**
 * Send message shortcut configuration.
 * - 'enter': Enter to send, Shift+Enter for newline (default)
 * - 'cmd-enter': Cmd/Ctrl+Enter to send, Enter for newline
 */
export type SendMessageShortcut = "enter" | "cmd-enter";

/**
 * Chat view location configuration.
 * - 'right': Open in the right sidebar (default)
 * - 'left': Open in the left sidebar
 */
export type ChatViewLocation = "right" | "left";

/** Where chat tabs show ([[Agent Console Vertical Tab Rail]]). */
export type TabDisplay = "horizontal" | "vertical";

export interface AgentClientPluginSettings {
	gemini: GeminiAgentSettings;
	claude: ClaudeAgentSettings;
	codex: CodexAgentSettings;
	kiro: KiroAgentSettings;
	opencode: OpenCodeAgentSettings;
	antigravity: AntigravityAgentSettings;
	customAgents: CustomAgentSettings[];
	/** Default agent ID for new views (renamed from activeAgentId for multi-session) */
	defaultAgentId: string;
	activeNoteAsDefaultContext: boolean;
	/** One-shot flag: context-note migration notice has been shown */
	migrationNoticeShown: boolean;
	/** Show OS system notifications on response completion and permission requests */
	enableSystemNotifications: boolean;
	/**
	 * Display language for the plugin's UI. "auto" (default) follows
	 * Obsidian's app language via getLanguage(); a locale code forces that
	 * language. Applied at load — changes take effect after an app reload.
	 * See [[Agent Console I18N]] § Decisions.
	 */
	language: LanguageSetting;
	debugMode: boolean;
	nodePath: string;
	/** Directory new chats launch in; blank = vault root. See Configurable Working Directory spec. */
	defaultWorkingDirectory: string;
	exportSettings: {
		defaultFolder: string;
		filenameTemplate: string;
		autoExportOnNewChat: boolean;
		autoExportOnCloseChat: boolean;
		openFileAfterExport: boolean;
		includeImages: boolean;
		imageLocation: "obsidian" | "custom" | "base64";
		imageCustomFolder: string;
		frontmatterTag: string;
	};
	// WSL settings (Windows only)
	windowsWslMode: boolean;
	windowsWslDistribution?: string;
	// Input behavior
	sendMessageShortcut: SendMessageShortcut;
	// View settings
	chatViewLocation: ChatViewLocation;
	/**
	 * How a new session's tab label is generated (F03 — AI Session Rename).
	 * Default `agent-suggested`. See [[ACP AI Session Rename]] § Settings.
	 */
	titleStrategy: TitleStrategy;
	/** Obsidian host-context briefing injected on first message (block selection + raw-edit escape). */
	obsidianSystemPrompt: ObsidianSystemPromptSettings;
	// Display settings
	displaySettings: {
		showEmojis: boolean;
		fontSize: number | null;
	};
	// Locally saved session metadata (for agents without session/list support)
	savedSessions: SavedSessionInfo[];
	/**
	 * I459 B4: the briefing each agent session got as ACP `systemPrompt`,
	 * deduplicated by content. See `services/system-prompt-store.ts`.
	 */
	systemPromptTexts: SystemPromptStore["systemPromptTexts"];
	sessionSystemPrompts: SystemPromptStore["sessionSystemPrompts"];
	/**
	 * Max saved chats (I202). One of 25, 50, 100, 250, 500, or `null` for
	 * unlimited. Read through `parseMaxSavedSessions`; written only by
	 * `SessionStorage.applyMaxSavedSessions`.
	 */
	maxSavedSessions: number | null;
	/**
	 * Persisted Session History source toggle. Defaults to "local" — the
	 * canonical local store is the source of truth for "your history"
	 * (Session History Source Model Decision 3). The last choice is remembered
	 * across opens (Decision 2; global scope).
	 */
	sessionHistorySource: SessionListSource;
	/**
	 * Per-launch cache of server-session metadata (launch key → entry),
	 * mirrored on connect via one `session/list`. Powers the disconnected
	 * Agent view with a "synced N ago" affordance (Decision 1). Keyed by
	 * launch, not agent id (I270); read and written only through
	 * `services/server-session-cache.ts`.
	 */
	serverSessionCache: Record<string, AgentSessionMetaCacheEntry>;
	/**
	 * Capabilities from each agent launch's last `initialize` (launch key →
	 * entry). Lets an unconnected tab offer the Agent view (I260).
	 */
	agentCapabilityCache: Record<string, AgentCapabilityCacheEntry>;
	// Last used model per agent (agentId → modelId)
	lastUsedModels: Record<string, string>;
	// Last used mode per agent (agentId → modeId)
	lastUsedModes: Record<string, string>;
	// Last used thought level / effort per agent (agentId → value of the
	// "thought_level" config option, e.g. Kiro CLI V3 effortLevel)
	lastUsedThoughtLevels: Record<string, string>;

	// Tab settings
	/** Restore open tabs on startup (default: true). See [[ACP Tab Persistence Across Restarts]] § Setting. */
	restoreTabsOnStartup: boolean;

	/**
	 * Where chat tabs show: the top strip or the vertical rail on the right
	 * edge. New installs start vertical (`applyFreshInstallDefaults`, I299);
	 * an existing data.json without the key reads as horizontal. See
	 * [[Agent Console Vertical Tab Rail]].
	 */
	tabDisplay: TabDisplay;
	/** Rail width: 32 = icon-only, else a whole-pixel width in 60..260. */
	tabRailWidth: number;
	/** Last width with names, restored by the rail's toggle (60..260). */
	tabRailNamedWidth: number;
	/**
	 * How the chevron tab list orders its rows while its search box is
	 * empty. Set only from the list's sort menu; never changes the strip or
	 * rail order. See [[Agent Console Type to Filter Tab List]].
	 */
	tabListSort: TabListSort;

	/**
	 * Confirm before closing the panel (focused Cmd+W) when it has 2+ open
	 * chats (default: true). See [[ACP Confirm Close With Multiple Tabs]].
	 */
	confirmCloseWithMultipleTabs: boolean;

	/**
	 * Most helper sessions working at once per Kiro process (b3 §6), 1–20,
	 * or `null` for Unlimited; default 8. A `create_session` request at the
	 * limit is rejected before Auto-allow. The key keeps its b2 name; the
	 * setting reads "Most helpers working at once". See
	 * [[Agent-Spawned Sessions]] §6.
	 */
	helperTabLimit: number | null;

	/**
	 * I544 P5 option (a) (D8): Auto-allow for every agent without a Mode menu
	 * of its own (Kiro CLI, OpenCode, custom agents), off by default. Not
	 * named `autoAllowPermissions`: that legacy top-level key is always saved
	 * `false`, so a 2.5.x device never auto-allows (it would cover Claude).
	 * Mirrored into each agent's `autoAllowPermissions` for 2.6.0 devices
	 * (`resolvers/auto-allow.ts`).
	 */
	globalAutoAllow: boolean;

	/**
	 * Vault folder scanned for Quick Prompts (one markdown note per prompt).
	 * Default `Quick Prompts`. See [[Agent Console Quick Prompts and Workflows]].
	 */
	quickPromptsFolder: string;

	/**
	 * Per-leaf saved tab state for restoration across Obsidian restarts.
	 *
	 * Optional: undefined means no state has been saved yet (first
	 * launch, or after explicit discard via SessionStorage.discardTabState).
	 * An explicit empty array `[]` is also a valid persisted state
	 * (degenerate but lossless under round-trip).
	 *
	 * See [[ACP Tab Persistence Across Restarts]] § Save / § Restore.
	 */
	perLeafTabStates?: PerLeafTabState[];

	/**
	 * One-time guard for the legacy `agent-client` → `agent-console`
	 * session-dir migration. See [[I68 Session storage dir hardcoded to
	 * old agent-client plugin id]].
	 */
	legacySessionsMigrated?: boolean;

	/**
	 * One-time guard for the D1 migration (Agent Console 2.5.0): a stored
	 * built-in Kiro engine "v2" from before it is reset to "default".
	 */
	kiroEngineDefaultMigrated?: boolean;

	/** One-shot guard for the first-run settings-import offer. */
	settingsImportOfferShown?: boolean;
	/**
	 * I302: the user dismissed the "update Kiro CLI to get V3" tip. Per vault
	 * install; never reset. Outside the settings-import slice.
	 */
	kiroV3UpdateTipDismissed?: boolean;
	/** Saved result of the plugin update check; see resolvers/update-check-decision.ts. */
	pluginUpdateCheck?: PluginUpdateCache;
	/**
	 * The newest release core (`major.minor.patch`) whose "What's new"
	 * highlights the user dismissed (I300). Fresh installs get the running
	 * version (`applyFreshInstallDefaults`), so only users who update see the
	 * card. Missing = an install from before the card, which sees it.
	 */
	lastSeenVersion?: string;

	/**
	 * One-time forward latch: set true the first time the user sends a
	 * message in any agent or imports settings once. Once true it stays
	 * true. Decides where "Import settings" renders in the settings pane —
	 * Top matter while un-configured, Advanced once set up (D5, see
	 * [[Agent Console Settings Pane Reorganization]]).
	 */
	hasCompletedSetup: boolean;
}

/** I536 D4: this device's one-time Auto-allow carry-over marker. */
const AUTO_ALLOW_CARRIED_OVER_KEY = "agent-console-auto-allow-carried-over";

/**
 * I544 P5 item 7: the last `globalAutoAllow` this device loaded or wrote
 * (vault localStorage, never synced). The migration Notice shows when a
 * recompute turns the switch on and this isn't `true`, so a per-agent toggle
 * on a 2.6.0 device can't turn Kiro on here silently.
 */
const GLOBAL_AUTO_ALLOW_SEEN_KEY = "agent-console-global-auto-allow-seen";

export default class AgentClientPlugin extends Plugin {
	settings: AgentClientPluginSettings;
	settingsService!: SettingsService;

	/** Registry for all chat view containers */
	viewRegistry = new ChatViewRegistry();

	/**
	 * Quick Prompts library — scans the configured folder and watches it for
	 * changes. Assigned in onload (before any ChatView mounts via registerView).
	 * See [[Agent Console Quick Prompts and Workflows]].
	 */
	quickPromptLibrary!: QuickPromptLibrary;

	/**
	 * In-memory LIFO stack of recently-closed ChatView leaf snapshots, for
	 * reopen-restore ([[ACP Restore Tabs on View Reopen]]). Lives on the plugin
	 * so it survives a leaf's unmount (the whole point — restore the tab set
	 * AFTER the panel closes). Session-scoped: never persisted, cleared on
	 * restart, so it can't contend with the leaf.id-keyed restart-restore path
	 * (which is empty-stack on a fresh launch).
	 */
	private recentlyClosedLeaves: ClosedLeafRecord[] = [];
	/**
	 * I400: reopens chat panels after a Settings disable → enable. Created
	 * only when the chat view registered. See [[I400 Turning the plugin off
	 * and on in Settings loses chat panels]].
	 */
	private toggleRestore: ToggleRestore | null = null;

	/**
	 * One-shot intent flag, set immediately before opening a deliberately-fresh
	 * view ("Open new view" menu item / command, or "New chat" with no panel
	 * open) and consumed once by that leaf's mount. A plain open (ribbon /
	 * "Open chat") leaves it false, so by default opening the panel RESTORES the
	 * last-closed tab set when "Restore tabs on startup" is on — resume by
	 * default, fresh only when explicitly asked. Restart goes through the
	 * leaf.id path, not this flag. See [[ACP Restore Tabs on View Reopen]].
	 */
	private forceFreshView = false;

	/** Map of viewId to AcpClient for multi-session support */
	private _acpClients: Map<string, AcpClient> = new Map();

	/**
	 * Attached panels' active, draft and queued state per parent connection
	 * ([[Agent-Spawned Sessions]] §7 Busy signal).
	 */
	readonly helperConnections = new HelperConnectionStore();

	/**
	 * Single owner of pending MCP sign-in state across all views.
	 * See MCP OAuth Prompt Surfacing spec.
	 */
	mcpAuthManager = new McpAuthManager();

	/**
	 * I544 P3: whether the "why Kiro asks" line on Kiro approval cards was
	 * dismissed on this device. Assigned in onload, before any view mounts.
	 */
	kiroAskHint!: KiroAskHintStore;
	private mcpAuthUnsubscribers: Map<string, () => void> = new Map();

	/**
	 * True only on a genuine fresh install (no data.json yet). Gates the
	 * one-time first-run onboarding (Phase B default-selection + Layer 3
	 * auto-open). Self-clears once onboarding saves settings.
	 */
	private isFirstRun = false;

	/**
	 * I498: settles once first-run onboarding has detected agents and written
	 * its default (or failed), so a settings import opened meanwhile reads the
	 * default the user will actually have. Already settled on later launches.
	 */
	private firstRunSettled: Promise<void> = Promise.resolve();
	private settleFirstRun: () => void = () => {};

	/**
	 * I306: whether this launch found no data.json. Set once in loadSettings()
	 * and never changed, unlike isFirstRun, which onboarding clears. Gates the
	 * first-run settings-import offer.
	 */
	private isFreshInstall = false;

	/**
	 * "Show what's new" forces the card on in every open chat view (I300).
	 * In memory only; a dismiss clears it.
	 */
	readonly whatsNewForced: WhatsNewForcedStore = createWhatsNewForcedStore();

	/**
	 * First-run facts store (design C): owns every detection cache, the
	 * detection epoch, each agent's own answer and the first-run setup
	 * registry. Created in onload once settings exist; probes are lazy (never
	 * started in onload). See `services/first-run-store.ts`.
	 */
	private firstRunStore: FirstRunStore | null = null;

	/**
	 * Create a quick-prompt note (clobber-safe) and open it for editing. Used by
	 * the "Quick prompts: New prompt" command, the ! create-on-no-match row, and
	 * "save composer as a prompt". `body` omitted → a placeholder body (the
	 * author writes the prompt in the opened note); provided → captured text.
	 * On a name collision the filename is disambiguated — an existing note is
	 * never overwritten (No-silent-data-loss).
	 */
	async createQuickPromptNote(opts: {
		label: string;
		body?: string;
	}): Promise<void> {
		const writer = this.makeQuickPromptWriter();
		const doCreate = async (): Promise<void> => {
			try {
				const { path, basename, collided } = await createQuickPrompt(
					writer,
					opts,
				);
				const file = this.app.vault.getAbstractFileByPath(path);
				if (file instanceof TFile) {
					await this.app.workspace.getLeaf(true).openFile(file);
				}
				new Notice(
					collided
						? t("notices.quickPromptCollided", { basename })
						: t("notices.quickPromptCreated", { basename }),
				);
			} catch (error) {
				getLogger().error("[QuickPrompts] create failed", error);
				new Notice(
					t("notices.quickPromptCreateFailed"),
				);
			}
		};
		// Slice 6: on the very first creation (no prompts yet AND the folder is
		// still the default), ask once where prompts should live, persist the
		// choice, then never ask again. Cancel aborts the whole creation
		// (No-silent-data-loss). The gate self-latches, so power users who set a
		// folder never see it and it never reappears after the first note.
		await runCreateWithFolderGate({
			promptCount: this.quickPromptLibrary.getPrompts().length,
			folder: this.settings.quickPromptsFolder,
			defaultFolder: DEFAULT_SETTINGS.quickPromptsFolder,
			chooseFolder: () =>
				new Promise<string | null>((resolve) => {
					new ChooseQuickPromptFolderModal(
						this.app,
						this.settings.quickPromptsFolder,
						resolve,
					).open();
				}),
			persistFolder: async (folder) => {
				await this.settingsService.updateSettings({
					quickPromptsFolder: folder,
				});
				await this.quickPromptLibrary.rescan();
			},
			create: doCreate,
		});
	}

	/**
	 * Build the quick-prompt note writer (clobber-safe creation + label
	 * rename). Shared by `createQuickPromptNote` and the chip Rename.
	 */
	private makeQuickPromptWriter(): VaultQuickPromptWriter {
		return new VaultQuickPromptWriter(
			this,
			() => this.settings.quickPromptsFolder,
			() =>
				this.quickPromptLibrary
					.getPrompts()
					.map(
						(p) =>
							p.path.split("/").pop()?.replace(/\.md$/i, "") ?? "",
					),
		);
	}

	/**
	 * Right-click (or the context-menu key) on a quick-prompt chip → a menu
	 * to manage the prompt behind it: Edit (open the note in a new tab),
	 * Copy (prompt text → clipboard), Rename (relabel the pill). Built where
	 * `app` is available; the chip just forwards the event. `showMenuAtEvent`
	 * anchors correctly for both mouse and keyboard activation.
	 */
	showQuickPromptChipMenu(
		prompt: QuickPrompt,
		evt: {
			detail: number;
			clientX: number;
			clientY: number;
			currentTarget: Element;
			nativeEvent: MouseEvent;
		},
	): void {
		const menu = new Menu();
		registerOpenMenu(menu);
		for (const entry of buildChipMenuItems()) {
			menu.addItem((item: MenuItem) => {
				item.setTitle(entry.title)
					.setIcon(entry.icon)
					.onClick(() => {
						void this.runQuickPromptChipAction(
							entry.action,
							prompt,
						);
					});
			});
		}
		showMenuAtEvent(menu, evt);
	}

	// ============================================================
	// obsidian://agent-console quick-prompt links
	// ([[Agent Console Quick Prompt URIs]])
	// ============================================================

	private uriRateLimit: UriRateLimitState = {};

	// obsidian://agent-console-chat links ([[Agent Console Chat ID]]): their
	// own 2 s rate limit (D14), separate from the quick-prompt one. The
	// handler is built once in onload.
	private chatLinkRateLimit: ChatLinkRateLimitState = {};
	private chatLinkHandler: ChatLinkFire = () => Promise.resolve();

	/**
	 * Handle an `obsidian://agent-console?prompt=…` fire. The rules live in
	 * `runUriFire`; this passes it the plugin's real state and views.
	 */
	private async handleQuickPromptUri(
		params: Record<string, string | undefined>,
	): Promise<void> {
		await runUriFire(params, {
			rateLimit: {
				get: () => this.uriRateLimit,
				set: (state) => {
					this.uriRateLimit = state;
				},
			},
			now: () => Date.now(),
			// I494: a link that starts the vault arrives before the first
			// quick-prompt scan has finished; runUriFire waits for it (bounded).
			library: this.quickPromptLibrary,
			promptsWaitMs: URI_PROMPTS_WAIT_MS,
			// A main-window timer, like the chat-link handler's, so the wait's
			// deadline holds when a popout closes or a window stops drawing.
			sleep: (ms) =>
				new Promise<void>((resolve) => window.setTimeout(resolve, ms)),
			// The stray-key rule stays macOS-only until probe P2 shows Obsidian
			// adds no keys of its own on Windows and Linux.
			strictKeys: Platform.isMacOS,
			planContext: () => ({
				agents: this.getAvailableAgents().map((a) => ({
					id: a.id,
					name: a.displayName,
				})),
				defaultAgentId: this.settings.defaultAgentId,
			}),
			openChatView: async () => {
				await this.activateView();
				return this.waitForChatViewOpener();
			},
			notify: (message) => {
				new Notice(t("notices.prefixed", { message }));
			},
			logError: (...args) => getLogger().error(...args),
		});
	}

	/**
	 * A just-created chat view mounts its React tree asynchronously. Wait on
	 * the real signal (the view's new-tab opener being registered), bounded to
	 * ~2 s of frames — never a blind sleep.
	 */
	private async waitForChatViewOpener(): Promise<ChatView | null> {
		const find = (): ChatView | null => {
			const active = this.getActiveChatView();
			if (active?.hasPromptOpener()) return active;
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
				if (leaf.view instanceof ChatView && leaf.view.hasPromptOpener()) {
					return leaf.view;
				}
			}
			return null;
		};
		for (let i = 0; i < 120; i++) {
			const view = find();
			if (view) return view;
			await new Promise<void>((resolve) =>
				window.requestAnimationFrame(() => resolve()),
			);
		}
		return null;
	}

	private async runQuickPromptChipAction(
		action: QuickPromptMenuAction,
		prompt: QuickPrompt,
	): Promise<void> {
		if (action === "edit") {
			const file = this.app.vault.getAbstractFileByPath(prompt.path);
			if (file instanceof TFile) {
				// New foreground tab (getLeaf(true)) — don't clobber the
				// current pane (tab-only per D-3a).
				await this.app.workspace.getLeaf(true).openFile(file);
			} else {
				new Notice(
					t("notices.quickPromptNoteNotFound", { label: prompt.label }),
				);
			}
			return;
		}
		if (action === "copy" || action === "copy-link") {
			// I234: both copy actions return focus to the composer.
			const view =
				this.getActiveChatView() ??
				(this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)[0]
					?.view as ChatView | undefined) ??
				null;
			await runChipCopy(action, prompt, {
				writeText: (text) => navigator.clipboard.writeText(text),
				notify: (message) => new Notice(message),
				logError: (message, error) => getLogger().error(message, error),
				vaultName: this.app.vault.getName(),
				refocus: () => scheduleComposerRefocus(view?.containerEl ?? null),
			});
			return;
		}
		// action === "rename" — relabel the PILL (`label:` frontmatter); the
		// filename is Obsidian's concern, so the prompt id stays stable.
		const writer = this.makeQuickPromptWriter();
		new RenamePromptModal(this.app, prompt.label, async (raw) => {
			try {
				await renamePromptLabel(writer, prompt, raw);
				// The library reconciles on the metadataCache change, so the
				// chip relabels live — no manual refresh.
			} catch (error) {
				getLogger().error("[QuickPrompts] rename failed", error);
				new Notice(
					t("notices.quickPromptRenameFailed"),
				);
			}
		}).open();
	}

	async onload() {
		await this.loadSettings();

		// I544 P3: one store for every card's "why Kiro asks" line, read once
		// from this vault's local storage; a storage event keeps another
		// document of the same origin in step.
		this.kiroAskHint = createKiroAskHintStore({
			loadLocalStorage: (key): unknown => this.app.loadLocalStorage(key) as unknown,
			saveLocalStorage: (key, value) => this.app.saveLocalStorage(key, value),
		});
		this.registerDomEvent(window, "storage", (event: StorageEvent) =>
			this.kiroAskHint.onStorage(event.key),
		);

		// I52 round 9: allow posting (a previous unload disposed the registry)
		// and remove notifications by id — close() alone leaves delivered
		// entries in Notification Center.
		initNotifications({
			statics: getRemoteNotificationStatics(),
			origin: window.location.origin,
		});

		// I52 round 7: closing a vault WINDOW skips plugin onunload entirely,
		// so the round-6 notification sweep never runs on that path and the
		// window's Notification Center entries orphan (click → dead closures
		// or wrong-vault activation). beforeunload DOES fire on window close,
		// so sweep there too; registerDomEvent detaches it on plugin unload.
		attachWindowCloseSweep(window, (win, event, handler) =>
			this.registerDomEvent(win, event, handler),
		);

		// Resolve the display locale before any UI, commands, or views
		// register, so every t() call renders in the right language.
		initLocale(this.settings.language);

		initializeLogger(this.settings);

		// I52 round 7.5: a force-quit / crash skips BOTH onunload and the
		// beforeunload sweep above, orphaning this session's Notification
		// Center entries. Electron 43's remote.Notification.getHistory/remove
		// let us clear them at startup. Scoped strictly to THIS vault's own tab
		// ids (legacy `<tabId>` and round-9 `<tabId>:<suffix>` tags) so other
		// vault windows' live notifications are never touched; never
		// removeAll(). Round 9: the sweep first waits for the app-wide quiet
		// minute, because a removal near another window's fresh posting loses
		// that posting's late click. Fire-and-forget — a sweep failure must
		// not delay or break onload.
		void sweepOwnedNotificationsAtStartup({
			notificationStatics: getRemoteNotificationStatics(),
			ownedTabIds: (this.settings.perLeafTabStates ?? []).flatMap((leaf) =>
				(leaf.tabs ?? []).map((tab) => tab.tabId),
			),
			origin: window.location.origin,
			onError: (error) =>
				getLogger().debug(
					"[I52] startup notification sweep error",
					error,
				),
		});

		// Initialize settings store
		this.settingsService = createSettingsService(this.settings, this);

		// I459 B4: keep the systemPrompt entries of sessions a saved record or
		// a restored tab still holds; drop the rest and unused texts.
		{
			const kept = tabSessionIds(this.settings.perLeafTabStates);
			for (const r of this.settings.savedSessions) kept.add(r.sessionId);
			void this.settingsService.sessionStore
				.pruneSystemPrompts(kept)
				.catch((e: unknown) =>
					getLogger().warn("[I459] systemPrompt prune failed:", e),
				);
		}
		this.firstRunStore = this.createFirstRunStore();

		// Quick Prompts library — scan + watch the configured folder. Created
		// before registerView so any ChatPanel that mounts can read it (it
		// starts empty and populates via the subscribe/notify path once the
		// initial scan runs).
		this.quickPromptLibrary = new QuickPromptLibrary(
			new VaultQuickPromptSource(
				this,
				() => this.settings.quickPromptsFolder,
			),
		);
		// QP-I27: defer the initial scan + watcher subscription to
		// onLayoutReady to skip the
		// create-on-load event storm (vault "create" fires for every existing
		// file during load — see docs.obsidian.md .../Vault/on('create')).
		// Frontmatter comes from each note's text (I494), so the scan no longer
		// needs the metadata cache; a link that arrives first waits in
		// runUriFire (resolveUriPrompt). Runs
		// immediately if layout is already ready (warm plugin enable).
		this.app.workspace.onLayoutReady(() => {
			void this.quickPromptLibrary.init();
		});

		// One-time migration of session files from the legacy
		// `agent-client` plugin dir into this plugin's own dir (I68).
		// Must complete before any view reads session history.
		await new SessionStorage(
			this,
			this.settingsService,
		).migrateLegacySessionsDir();

		// Do NOT detach existing chat leaves here. Obsidian restores
		// chat leaves from workspace.json with their original leaf.id,
		// and tab state is keyed on leaf.id (I47). Detaching destroys
		// the restored leaf, so activateView() mints a fresh id and the
		// saved tab state never matches. Obsidian auto-unregisters view
		// types on unload, so registerView does not throw on reload.
		const chatViewRegistered = registerChatViewSafely(
			this,
			(leaf) => new ChatView(leaf, this),
			(message) => new Notice(message),
			(message, error) => getLogger().error(message, error),
		);

		// I400: a user disable in Settings detaches every chat leaf, and the
		// re-enable opens none. Snapshot the open chat leaves at unload: this
		// callback is registered after registerView, and Component.unload runs
		// callbacks newest-first, so it runs while the leaves still exist.
		// onUserEnable() reopens them.
		if (chatViewRegistered) {
			this.toggleRestore = this.createToggleRestore();
			const toggleRestore = this.toggleRestore;
			this.register(() => toggleRestore.snapshot());
		}

		// I157: migrate leaves persisted under the legacy `agent-client-chat-view`
		// type (the string shared with the upstream Agent Client plugin — the
		// registerView collision that broke load when both were enabled).
		// Deferred to onLayoutReady so the restored leaves exist; re-homing them
		// preserves leaf.id, so tab state (keyed on leaf.id, I47) re-associates
		// on remount. Registered before the first-run onboarding onLayoutReady
		// below so it runs first.
		this.app.workspace.onLayoutReady(() => {
			// Only migrate ORPHANED legacy leaves. If the upstream Agent Client
			// is enabled it still registers agent-client-chat-view, so those
			// leaves are ITS live panels — re-homing them would hijack the
			// incumbent (the exact case an existing Agent Client user installing
			// Agent Console would hit). Skip the migration entirely then.
			const legacyTypeRegistered = !!(
				this.app as unknown as {
					viewRegistry?: { viewByType?: Record<string, unknown> };
				}
			).viewRegistry?.viewByType?.[LEGACY_CHAT_VIEW_TYPE];
			const migrated = migrateLegacyChatViewType(this.app.workspace, {
				legacyTypeRegistered,
			});
			if (migrated > 0) {
				getLogger().info(
					`I157: migrated ${migrated} legacy chat view leaf(s) to ${VIEW_TYPE_CHAT}`,
				);
			}
		});

		// Chat links (Chat ID D12): the whole handler lives in
		// services/chat-link-handler.ts; this wires it to the workspace, the
		// panels' bridges, settings and its own rate-limit state.
		this.chatLinkHandler = createChatLinkHandler<WorkspaceLeaf>({
			workspace: this.app.workspace,
			viewType: VIEW_TYPE_CHAT,
			getBridge: (leaf) => leaf.view instanceof ChatView ? leaf.view.getOpenChat() : null,
			restoreTabsOnStartup: () => this.settings.restoreTabsOnStartup,
			perLeafTabStates: () => this.settings.perLeafTabStates ?? [],
			savedSessions: () => this.settingsService.getSavedSessions(),
			lastActiveChatViewId: () => this.lastActiveChatViewId,
			getTargetChatLeaf: () => this.getTargetChatLeaf(),
			activateView: () => this.activateView(),
			waitForChatViewOpener: () => this.waitForChatViewOpener(),
			rateLimit: {
				get: () => this.chatLinkRateLimit,
				set: (state) => {
					this.chatLinkRateLimit = state;
				},
			},
			now: () => Date.now(),
			// A main-window timer keeps a wait's deadline going when a
			// popout closes or a window stops drawing frames.
			sleep: (ms) =>
				new Promise<void>((resolve) => window.setTimeout(resolve, ms)),
			notify: (message) => new Notice(message),
			logError: (message, error) => getLogger().error(message, error),
		});

		// I157 (onload resilience): route registrations through a guarded harness
		// so one failing registration (e.g. a colliding view type or command id)
		// degrades to a notice + one missing feature instead of aborting onload.
		runRegistrations(
			[
				{
					label: t("notices.bootPartHoverPreview"),
					run: () =>
						this.registerHoverLinkSource(HOVER_LINK_SOURCE, {
							display: "Agent Console",
							defaultMod: true,
						}),
				},
				{
					label: t("notices.bootPartRibbon"),
					run: () => {
						addIcon("agent-console", AGENT_CONSOLE_SVG);
						const ribbonIconEl = this.addRibbonIcon(
							"agent-console",
							"Agent Console",
							(_evt: MouseEvent) => {
								void this.activateView();
							},
						);
						ribbonIconEl.addClass("agent-console-ribbon-icon");
					},
				},
				{
					label: t("notices.bootPartCommands"),
					run: () => {
						this.registerCoreCommands();
						this.registerAgentCommands();
						this.registerPermissionCommands();
						this.registerBroadcastCommands();
					},
				},
				{
					label: t("notices.bootPartUriHandler"),
					run: () =>
						this.registerObsidianProtocolHandler(
							QUICK_PROMPT_URI_ACTION,
							(params) => {
								void this.handleQuickPromptUri(params);
							},
						),
				},
				{
					label: t("notices.bootPartUriHandler"),
					run: () =>
						this.registerObsidianProtocolHandler(
							CHAT_LINK_ACTION,
							(params) => {
								void this.chatLinkHandler(params);
							},
						),
				},
				{
					label: t("notices.bootPartSettingsTab"),
					run: () =>
						this.addSettingTab(
							new AgentClientSettingTab(this.app, this),
						),
				},
			],
			{
				notify: (message) => new Notice(message),
				logError: (message, error) => getLogger().error(message, error),
			},
		);

		// First-run, one-shot offer to import settings from another agent plugin.
		void this.maybeOfferSettingsImport();

		// First-run onboarding (Phase B default-selection + Layer 3 auto-open),
		// deferred to onLayoutReady so the login-shell agent probes never run on
		// the critical load path. Runs once; self-clears by saving settings.
		this.app.workspace.onLayoutReady(() => {
			void this.maybeFirstRunOnboarding();
		});

		// Clean up all ACP sessions when Obsidian quits
		// Note: We don't wait for disconnect to complete to avoid blocking quit
		this.registerEvent(
			this.app.workspace.on("quit", () => {
				// I52 round 9: post nothing after this point — a turn ended by
				// the disconnect below would otherwise post "response complete"
				// after the beforeunload sweep, as an orphan.
				disposeNotifications();
				// Fire and forget - don't block Obsidian from quitting
				for (const [viewId, client] of this._acpClients) {
					// I388: no initialize still in flight may respawn it.
					client.retire();
					client.disconnect().catch((error) => {
						getLogger().warn(
							`Quit cleanup error for view ${viewId}:`,
							error,
						);
					});
				}
				this._acpClients.clear();
			}),
		);
	}

	/**
	 * I400: the user turned the plugin on in Settings (never at startup).
	 * Reopen the chat panels a Settings disable closed. Obsidian doesn't await
	 * this hook.
	 */
	onUserEnable() {
		void this.toggleRestore
			?.restore()
			.catch((error) =>
				getLogger().error("[I400] chat panel restore failed", error),
			);
	}

	/** I400: the saved tab state a restored chat leaf adopts on mount. */
	takePendingRestore(leafId: string): PerLeafTabState | null {
		return this.toggleRestore?.takePendingRestore(leafId) ?? null;
	}

	private createToggleRestore(): ToggleRestore {
		const leafId = (leaf: WorkspaceLeaf): string | undefined =>
			(leaf as unknown as { id?: string }).id;
		return createToggleRestore({
			viewType: VIEW_TYPE_CHAT,
			loadLocalStorage: (key): unknown => this.app.loadLocalStorage(key) as unknown,
			saveLocalStorage: (key, value) =>
				this.app.saveLocalStorage(key, value),
			openChatLeafIds: () =>
				this.app.workspace
					.getLeavesOfType(VIEW_TYPE_CHAT)
					.map(leafId)
					.filter((id): id is string => typeof id === "string"),
			savedLeafStates: () => this.settings.perLeafTabStates,
			restoreEnabled: () => this.settings.restoreTabsOnStartup,
			whenLayoutReady: (callback) =>
				this.app.workspace.onLayoutReady(callback),
			createLeaf: (index) => {
				const leaf = this.createNewChatLeaf(index > 0);
				const id = leaf ? leafId(leaf) : undefined;
				if (!leaf || !id) return null;
				return {
					id,
					setViewState: (state) => leaf.setViewState(state),
					detach: () => leaf.detach(),
				};
			},
			pruneSavedLeaf: (id) => {
				void this.settingsService.removeTabStateForLeaf(id);
			},
			log: (message, error) => getLogger().error(message, error),
			now: () => Date.now(),
		});
	}

	onunload() {
		// First-run store: cancel the Settings debounce, unsubscribe from
		// settings and drop the setup registry.
		this.firstRunStore?.dispose();

		// I400: drop restores that never mounted.
		this.toggleRestore?.clear();

		// I14: close any open dropdown menu so a reload (BRAT update,
		// disable/enable, or the screenshot setup.sh) doesn't leave an orphaned
		// native popup on screen — it would otherwise survive unload, and the
		// next screenshot run would capture it.
		closeOpenMenus();

		// I52 round 6: sweep our OS notifications out of Notification Center.
		// An entry that outlives this JS context (plugin reload / app quit)
		// becomes an orphan whose click either does nothing (dead closures) or
		// foregrounds the wrong vault window via macOS default app activation.
		// I52 round 9: nothing may post after the sweep (a turn ended by the
		// ACP disconnect below would otherwise orphan a notification). A throw
		// here must not skip the disconnect below, or agent processes leak.
		try {
			closeAllNotifications();
		} catch (error) {
			getLogger().debug("[I52] notification teardown sweep failed", error);
		} finally {
			disposeNotifications();
		}

		// Chat Timestamps: stop the day store's midnight timer and listeners,
		// so teardown doesn't depend on every view's React cleanup running.
		localDayStore.dispose();

		// Clear registry (sidebar views are managed by Obsidian workspace)
		this.viewRegistry.clear();

		// Stop watching the Quick Prompts folder.
		this.quickPromptLibrary?.destroy();

		// Disconnect all ACP clients (kill agent processes). Retire every
		// client first (I388: no initialize still in flight may respawn it),
		// so a helper tab whose parent disconnects before it sees itself
		// retired and writes no detach row ([[Agent-Spawned Sessions]] §2).
		for (const [, client] of this._acpClients) client.retire();
		for (const [, client] of this._acpClients) {
			client.disconnect().catch(() => {});
		}
		this._acpClients.clear();
		for (const unsubscribe of this.mcpAuthUnsubscribers.values()) {
			unsubscribe();
		}
		this.mcpAuthUnsubscribers.clear();
		this.mcpAuthManager.destroy();
	}

	/**
	 * I536: whether Agent Console answers this launch's permission requests
	 * for it, from that agent's own Auto-allow setting. Read when a request
	 * arrives, so a settings change applies to the next request of every
	 * client of that agent. No launch (before initialize, after teardown):
	 * off.
	 */
	isAutoAllowOn(config: AutoAllowLaunch | null): boolean {
		return isAutoAllowOn(this.settings, config);
	}

	/**
	 * Get or create an AcpClient for a specific view.
	 * Each ChatView has its own AcpClient for independent sessions.
	 *
	 * `trackMcpAuth: false` creates a helper tab's client, which will run
	 * attached to its parent tab's process ([[Agent-Spawned Sessions]] §2):
	 * MCP auth events arrive on the parent's connection, so the MCP auth
	 * manager doesn't track it. It is still in the map, so unload reaches it.
	 */
	getOrCreateAcpClient(
		viewId: string,
		opts: { trackMcpAuth?: boolean } = {},
	): AcpClient {
		let client = this._acpClients.get(viewId);
		// I388: a retired client (its tab closed, retirement still finishing)
		// is never handed out; this id gets a fresh client.
		if (!client || client.isRetired()) {
			this.mcpAuthUnsubscribers.get(viewId)?.();
			this.mcpAuthUnsubscribers.delete(viewId);
			client = new AcpClient(this);
			this._acpClients.set(viewId, client);
			if (opts.trackMcpAuth !== false) {
				this.mcpAuthUnsubscribers.set(
					viewId,
					this.mcpAuthManager.trackClient(viewId, client),
				);
			}
		}
		return client;
	}

	/**
	 * Remove and disconnect the AcpClient for a specific view.
	 * Called when a ChatView is closed.
	 */
	async removeAcpClient(
		viewId: string,
		unsentDiscard?: UnsentDiscardDecision,
	): Promise<void> {
		this.mcpAuthUnsubscribers.get(viewId)?.();
		this.mcpAuthUnsubscribers.delete(viewId);
		const client = this._acpClients.get(viewId);
		if (client) {
			// I388: before the first await, so an initialize already in flight
			// for this tab can't start an agent. The entry stays in the map
			// until retirement finishes, so quit and unload still reach it.
			client.retire();
			try {
				// I259: an explicit tab close deletes a never-sent session
				// first. View close, unmount and unload pass nothing (keep).
				const retired = await retireClosedTabClient(
					client,
					unsentDiscard ?? { kind: "keep", reason: "no-session" },
					(message, error) => getLogger().warn(message, error),
				);
				// b3 §5: the helper keeps working with no tab, so its record
				// is stale until a tab that renders its replay saves again.
				// The client holds no SessionStore; the plugin does.
				if (retired) {
					await this.settingsService.sessionStore
						.markHelperStale(retired.releasedHelperId)
						.catch((error: unknown) =>
							getLogger().warn("[b3] markHelperStale failed:", error),
						);
				}
			} catch (error) {
				getLogger().warn(
					`Failed to disconnect client for view ${viewId}:`,
					error,
				);
			}
			// A replacement created while retiring keeps its entry.
			if (this._acpClients.get(viewId) === client) {
				this._acpClients.delete(viewId);
			}
		}
		// Note: lastActiveChatViewId is now managed by viewRegistry
		// Clearing happens automatically when view is unregistered
	}

	/**
	 * Get the last active ChatView ID for keybind targeting.
	 */
	get lastActiveChatViewId(): string | null {
		return this.viewRegistry.getFocusedId();
	}

	/**
	 * Set the last active ChatView ID.
	 * Called when a ChatView receives focus or interaction.
	 */
	setLastActiveChatViewId(viewId: string | null): void {
		if (viewId) {
			this.viewRegistry.setFocused(viewId);
		}
	}

	/**
	 * Resolve the registry-stored leaf-level ID to the active tab's
	 * tab.tabId, which is what ChatPanel listeners filter on. For floating
	 * chats (no tabs) the floating viewId is returned unchanged because it
	 * already matches what the registry stores.
	 *
	 * Use this in `addCommand` callbacks instead of `this.lastActiveChatViewId`
	 * to ensure events route to the active tab's ChatPanel listener (I33).
	 */
	private getDispatchTargetId(): string | null {
		const focusedId = this.lastActiveChatViewId;
		if (!focusedId) return null;

		const chatView = this.app.workspace
			.getLeavesOfType(VIEW_TYPE_CHAT)
			.find((l) => (l.view as ChatView)?.viewId === focusedId)?.view as
			| ChatView
			| undefined;

		return chatView?.getActiveTabId() ?? focusedId;
	}

	/**
	 * I202 review: session ids of every open tab in every chat panel, plus
	 * reopenable closed tabs and closed panels. Read by SessionStorage so
	 * eviction and cleanup never touch them, whether or not tab state is saved.
	 */
	getLiveSessionIds(): string[] {
		const ids: string[] = [];
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
			if (leaf.view instanceof ChatView) ids.push(...leaf.view.liveSessionIds());
		}
		ids.push(...tabSessionIds(this.recentlyClosedLeaves));
		return ids;
	}

	/**
	 * I202: "Clean up unused chat files". Reports how many transcript files
	 * no chat or tab uses (and their size), confirms, then moves them to the
	 * trash through SessionStorage, which re-checks references in its lock.
	 */
	private async confirmCleanUpChatFiles(): Promise<void> {
		let unused: Awaited<
			ReturnType<SettingsService["findUnusedSessionFiles"]>
		>;
		try {
			unused = await this.settingsService.findUnusedSessionFiles();
		} catch (error) {
			console.error("[Agent Console] Chat file cleanup failed", error);
			new Notice(t("notices.chatFilesCleanupFailed"));
			return;
		}
		if (unused.length === 0) {
			new Notice(t("notices.noUnusedChatFiles"));
			return;
		}
		const size = formatSize(unused.reduce((sum, f) => sum + f.size, 0));
		new ConfirmTrashChatsModal(
			this.app,
			{
				title: t("modals.confirmTrashChats.cleanupTitle"),
				body: t("modals.confirmTrashChats.cleanupBody", {
					count: unused.length,
					size,
				}),
			},
			() => {
				void this.settingsService
					.trashUnusedSessionFiles()
					.then((result) => {
						new Notice(
							t("notices.chatFilesTrashed", {
								count: result.count,
								size: formatSize(result.bytes),
							}),
						);
					})
					.catch((error: unknown) => {
						console.error("[Agent Console] Chat file cleanup failed", error);
						new Notice(t("notices.chatFilesCleanupFailed"));
					});
			},
		).open();
	}

	/**
	 * True when at least one chat view leaf is open (any location, incl.
	 * floating). Used to context-gate navigate / act-on-chat / broadcast
	 * commands so a cold-start palette surfaces only Open chat / New chat /
	 * New chat with agent…. See command-palette rationalization spec (C3).
	 */
	private hasOpenChatView(): boolean {
		return isChatCommandAvailable(
			this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT).length,
		);
	}

	/**
	 * Find an open chat-view leaf to target, preferring the focus-tracked one
	 * and falling back to the first open leaf. Returns null only when no chat
	 * view is open at all. Keyed on existence (not focus) so "New chat" routes
	 * to the right panel even when focus tracking hasn't registered one.
	 */
	private getTargetChatLeaf(): WorkspaceLeaf | null {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT);
		if (leaves.length === 0) return null;
		const focusedId = this.lastActiveChatViewId;
		const focused = focusedId
			? leaves.find((l) => (l.view as ChatView)?.viewId === focusedId)
			: undefined;
		return focused ?? leaves[0];
	}

	/**
	 * Start a chat from any state (browser-tab model). When a chat view is
	 * open, open a NEW tab (optionally on a specific agent) in it; when none
	 * is open, open a panel. Either branch always produces a visible chat, so
	 * no start-a-chat command can silently no-op (kills the I82 class). The
	 * decision is existence-based, so it never spawns a duplicate tab from a
	 * null focus target.
	 */
	async startChat(agentId?: string): Promise<void> {
		const leaf = this.getTargetChatLeaf();
		const action = computeStartChat(leaf !== null, agentId);
		if (action.kind === "open-panel") {
			// No chat view open — open one (on a specific agent, else default).
			if (action.agentId) {
				await this.openNewChatViewWithAgent(action.agentId);
			} else {
				// "New chat" with no panel open is an explicit fresh start.
				this.forceFreshView = true;
				await this.activateView();
			}
			return;
		}
		// add-tab: open a new tab on the chosen agent in the existing panel.
		const view = leaf?.view;
		if (view instanceof ChatView) {
			view.addTab(action.agentId);
			await this.app.workspace.revealLeaf(leaf as WorkspaceLeaf);
			this.focusLeafComposer(leaf as WorkspaceLeaf);
		}
	}

	/**
	 * Capture a closed leaf's tab-set snapshot onto the recently-closed stack
	 * for reopen-restore. A null record (leaf not worth restoring — a lone
	 * fresh tab with no session and no draft) is ignored, so callers can pass
	 * buildClosedLeafRecord(...) directly. See [[ACP Restore Tabs on View Reopen]].
	 */
	captureClosedLeaf(record: ClosedLeafRecord | null): void {
		if (!record) return;
		this.recentlyClosedLeaves = pushClosedTab(
			this.recentlyClosedLeaves,
			record,
			RECENTLY_CLOSED_CAP,
		);
	}

	/**
	 * Pop the most-recently-closed leaf snapshot (LIFO) for a freshly-opened
	 * ChatView leaf to adopt. Returns null when the stack is empty (fresh open
	 * → single idle tab). Prunes the popped snapshot's now-orphaned data.json
	 * entry — its old leafId will never match a future leaf, so leaving it
	 * would grow data.json across reopens.
	 */
	adoptClosedLeaf(): ClosedLeafRecord | null {
		const { record, stack } = popClosedTab(this.recentlyClosedLeaves);
		this.recentlyClosedLeaves = stack;
		if (record) {
			void this.settingsService.removeTabStateForLeaf(record.leafId);
		}
		return record;
	}

	/**
	 * Consume the one-shot force-fresh-view intent (read + clear). Returns true
	 * only on the fresh-leaf mount immediately following an explicit "new view"
	 * action ("Open new view" or "New chat" with no panel); a plain ribbon /
	 * "Open chat" open reads false, so it restores the last-closed tab set.
	 */
	consumeForceFreshView(): boolean {
		const fresh = this.forceFreshView;
		this.forceFreshView = false;
		return fresh;
	}

	async activateView() {
		const { workspace } = this.app;

		let leaf: WorkspaceLeaf | null = null;
		const leaves = workspace.getLeavesOfType(VIEW_TYPE_CHAT);

		if (leaves.length > 0) {
			// Find the leaf matching lastActiveChatViewId, or fall back to first leaf
			const focusedId = this.lastActiveChatViewId;
			if (focusedId) {
				leaf =
					leaves.find(
						(l) => (l.view as ChatView)?.viewId === focusedId,
					) || leaves[0];
			} else {
				leaf = leaves[0];
			}
		} else {
			leaf = this.createNewChatLeaf(false);
			if (leaf) {
				await leaf.setViewState({
					type: VIEW_TYPE_CHAT,
					active: true,
				});
			}
		}

		if (leaf) {
			await workspace.revealLeaf(leaf);
			this.focusLeafComposer(leaf);
		}
	}

	/**
	 * Focus the textarea in a ChatView leaf.
	 */
	/**
	 * Make a chat leaf active (moving keyboard focus to it) and drop the caret
	 * into its ACTIVE tab's composer. Used by Open chat / view activation and by
	 * startChat. revealLeaf alone makes a sidebar leaf visible but does NOT move
	 * keyboard focus (I136 H2), so setActiveLeaf({ focus: true }) is required;
	 * the composer focus is deferred one frame so it lands after Obsidian
	 * finishes activating the leaf (H3). focusActiveTabComposer targets the
	 * active tab's composer, never a hidden background tab's (I136 H1).
	 */
	private focusLeafComposer(leaf: WorkspaceLeaf): void {
		this.app.workspace.setActiveLeaf(leaf, { focus: true });
		const viewContainerEl = leaf.view?.containerEl;
		if (viewContainerEl) {
			window.requestAnimationFrame(() => {
				focusActiveTabComposer(viewContainerEl);
			});
		}
	}

	/**
	 * Focus the next or previous ChatView in the list.
	 * Uses ChatViewRegistry which includes both sidebar and floating views.
	 */
	private focusChatView(direction: "next" | "previous"): void {
		if (direction === "next") {
			this.viewRegistry.focusNext();
		} else {
			this.viewRegistry.focusPrevious();
		}
	}

	/**
	 * Create a new leaf for ChatView based on the configured location setting.
	 * @param isAdditional - true when opening additional views (e.g., Open New View)
	 */
	private createNewChatLeaf(isAdditional: boolean): WorkspaceLeaf | null {
		const { workspace } = this.app;
		const location = this.settings.chatViewLocation;

		switch (location) {
			case "left":
				return isAdditional
					? this.createSidebarTab("left")
					: workspace.getLeftLeaf(false);
			case "right":
				return isAdditional
					? this.createSidebarTab("right")
					: workspace.getRightLeaf(false);
			default:
				return workspace.getRightLeaf(false);
		}
	}

	/**
	 * Create a new tab within an existing sidebar tab group.
	 * Uses the parent of an existing chat leaf to add a sibling tab,
	 * avoiding the vertical split caused by getRightLeaf(true).
	 */
	private createSidebarTab(side: "right" | "left"): WorkspaceLeaf | null {
		const { workspace } = this.app;
		const split =
			side === "right" ? workspace.rightSplit : workspace.leftSplit;

		// Find an existing chat leaf in this sidebar to get its tab group
		const existingLeaves = workspace.getLeavesOfType(VIEW_TYPE_CHAT);
		const sidebarLeaf = existingLeaves.find(
			(leaf) => leaf.getRoot() === split,
		);

		if (sidebarLeaf) {
			const tabGroup = sidebarLeaf.parent;
			// Index is clamped by Obsidian, so a large value appends to the end
			return workspace.createLeafInParent(
				tabGroup,
				Number.MAX_SAFE_INTEGER,
			);
		}

		// Fallback: no existing chat leaf in sidebar, create first one
		return side === "right"
			? workspace.getRightLeaf(false)
			: workspace.getLeftLeaf(false);
	}

	/**
	 * Open a new chat view with a specific agent.
	 * Always creates a new view (doesn't reuse existing).
	 */
	async openNewChatViewWithAgent(agentId: string): Promise<void> {
		// Explicit "new view" — do NOT adopt the last-closed tab set.
		this.forceFreshView = true;
		const leaf = this.createNewChatLeaf(true);
		if (!leaf) {
			getLogger().warn("Failed to create new leaf");
			return;
		}

		await leaf.setViewState({
			type: VIEW_TYPE_CHAT,
			active: true,
			state: { initialAgentId: agentId },
		});

		await this.app.workspace.revealLeaf(leaf);

		// Focus textarea after revealing the leaf
		const viewContainerEl = leaf.view?.containerEl;
		if (viewContainerEl) {
			window.setTimeout(() => {
				const textarea = viewContainerEl.querySelector(
					"textarea.agent-client-chat-input-textarea",
				);
				if (textarea?.instanceOf(HTMLTextAreaElement)) {
					textarea.focus();
				}
			}, 0);
		}
	}

	/**
	 * Get the active sidebar ChatView (for tab commands).
	 */
	getActiveChatView(): ChatView | null {
		const focusedId = this.lastActiveChatViewId;
		if (!focusedId) return null;
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT);
		for (const leaf of leaves) {
			const view = leaf.view;
			if (view instanceof ChatView && view.viewId === focusedId) {
				return view;
			}
		}
		return null;
	}

	/**
	 * Get all available agents (claude, codex, gemini, custom)
	 */
	getAvailableAgents(): Array<{ id: string; displayName: string }> {
		return getAvailableAgentsFromSettings(this.settings);
	}

	/**
	 * Register commands for each configured agent
	 */
	private registerCoreCommands(): void {
		this.addCommand({
			id: "open-chat-view",
			name: t("commands.openChat"),
			callback: () => {
				void this.activateView();
			},
		});

		// I300: re-show the "What's new" card (or the release notes).
		this.addCommand({
			id: "show-whats-new",
			name: t("commands.showWhatsNew"),
			callback: () => {
				void showWhatsNew({
					currentVersion: this.manifest.version,
					forcedStore: this.whatsNewForced,
					activateView: () => this.activateView(),
					openUrl: (url) => {
						window.open(url, "_blank");
					},
				});
			},
		});

		// I202: move transcript files no chat or tab uses to the trash.
		this.addCommand({
			id: "clean-up-unused-chat-files",
			name: t("commands.cleanUpChatFiles"),
			callback: () => {
				void this.confirmCleanUpChatFiles();
			},
		});

		this.addCommand({
			id: "focus-next-chat-view",
			name: t("commands.focusNextView"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.focusChatView("next");
				}
				return true;
			},
		});

		this.addCommand({
			id: "focus-previous-chat-view",
			name: t("commands.focusPreviousView"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.focusChatView("previous");
				}
				return true;
			},
		});

		// Tab commands
		this.addCommand({
			id: "close-session-tab",
			name: t("commands.closeSessionTab"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.getActiveChatView()?.closeActiveTab();
				}
				return true;
			},
		});

		this.addCommand({
			id: "next-session-tab",
			name: t("commands.nextSessionTab"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.getActiveChatView()?.nextTab();
				}
				return true;
			},
		});

		this.addCommand({
			id: "previous-session-tab",
			name: t("commands.previousSessionTab"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.getActiveChatView()?.prevTab();
				}
				return true;
			},
		});

		this.addCommand({
			id: "show-tab-list",
			name: t("commands.showTabList"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.getActiveChatView()?.showTabList();
				}
				return true;
			},
		});

		// Jump to start of latest reply: handled by the focused view's active
		// tab (MessageList). No default hotkey (plugin guidelines).
		this.addCommand({
			id: "jump-to-reply-start",
			name: t("commands.jumpToReplyStart"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.app.workspace.trigger(
						JUMP_TO_REPLY_START_EVENT,
						this.getDispatchTargetId(),
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: "rename-tab-with-ai",
			name: t("commands.renameTabWithAi"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.getActiveChatView()?.aiRenameActiveTab();
				}
				return true;
			},
		});

		this.addCommand({
			id: "reopen-closed-session",
			name: t("commands.reopenClosedTab"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.getActiveChatView()?.reopenClosedTab();
				}
				return true;
			},
		});

		this.addCommand({
			id: "open-session-history",
			name: t("commands.openSessionHistory"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.getActiveChatView()?.openSessionHistory();
				}
				return true;
			},
		});

		this.addCommand({
			id: "open-new-view",
			name: t("commands.openNewView"),
			callback: () => {
				void this.openNewChatViewWithAgent(
					this.settings.defaultAgentId,
				);
			},
		});

		this.addCommand({
			id: "import-settings",
			name: t("commands.importSettings"),
			callback: () => {
				this.openImportSettingsModal();
			},
		});

		this.addCommand({
			id: "quick-prompt-search",
			name: t("commands.quickPromptsSearch"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					const prompts = this.quickPromptLibrary.getPrompts();
					if (prompts.length === 0) {
						new Notice(
							t("notices.noQuickPromptsFound", { folder: this.settings.quickPromptsFolder }),
						);
						return true;
					}
					this.viewRegistry.toFocused((view) =>
						view.startQuickPromptSearch(),
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: "quick-prompt-new",
			name: t("commands.quickPromptsNew"),
			callback: () => {
				void this.createQuickPromptNote({
					label: t("chat.quickPrompts.newPromptName"),
				});
			},
		});

		this.addCommand({
			id: "quick-prompt-save-composer",
			name: t("commands.quickPromptsSaveComposer"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.viewRegistry.toFocused((view) =>
						view.saveComposerAsQuickPrompt(),
					);
				}
				return true;
			},
		});
	}

	private registerAgentCommands(): void {
		this.addCommand({
			id: "new-chat-with-agent",
			name: t("commands.newChatWithAgent"),
			callback: () => {
				new AgentPickerModal(
					this.app,
					this.getAvailableAgents(),
					(agentId) => {
						void this.startChat(agentId);
					},
				).open();
			},
		});
	}

	private registerPermissionCommands(): void {
		this.addCommand({
			id: "approve-active-permission",
			name: t("commands.approvePermission"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.app.workspace.trigger(
						"agent-console:approve-active-permission",
						this.getDispatchTargetId(),
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: "reject-active-permission",
			name: t("commands.rejectPermission"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.app.workspace.trigger(
						"agent-console:reject-active-permission",
						this.getDispatchTargetId(),
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: "toggle-auto-mention",
			name: t("commands.toggleActiveNote"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.app.workspace.trigger(
						"agent-console:toggle-auto-mention",
						this.getDispatchTargetId(),
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: "new-chat",
			name: t("commands.newChat"),
			callback: () => {
				void this.startChat();
			},
		});

		this.addCommand({
			id: "cancel-current-message",
			name: t("commands.cancelMessage"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.app.workspace.trigger(
						"agent-console:cancel-message",
						this.getDispatchTargetId(),
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: "export-chat",
			name: t("commands.exportChat"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.app.workspace.trigger(
						"agent-console:export-chat",
						this.getDispatchTargetId(),
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: "reload-session",
			name: t("commands.reloadSession"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.app.workspace.trigger(
						"agent-console:reload-session",
						this.getDispatchTargetId(),
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: "hard-reload-session",
			name: t("commands.restartSessionFresh"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.app.workspace.trigger(
						"agent-console:hard-reload-session",
						this.getDispatchTargetId(),
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: "reauthenticate-mcp-servers",
			name: t("commands.reauthMcp"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.openMcpReauthentication();
				}
				return true;
			},
		});
	}

	/**
	 * Open the MCP re-authentication flow: a picker of servers waiting for
	 * sign-in, or — when none are waiting (e.g. a token expired mid-session)
	 * — a confirm-gated session restart that re-triggers sign-in prompts.
	 * Also invoked by the inline transcript affordance (McpAuthBanner).
	 */
	openMcpReauthentication(): void {
		if (this.mcpAuthManager.getPending().length > 0) {
			new McpAuthSuggestModal(this.app, this.mcpAuthManager).open();
		} else {
			new McpAuthReconnectModal(this.app, () => {
				this.app.workspace.trigger(
					"agent-console:hard-reload-session",
					this.getDispatchTargetId(),
				);
			}).open();
		}
	}

	/**
	 * Register broadcast commands for multi-view operations
	 */
	private registerBroadcastCommands(): void {
		// Broadcast prompt: Copy prompt from active view to all other views
		this.addCommand({
			id: "broadcast-prompt",
			name: t("commands.broadcastPrompt"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					this.broadcastPrompt();
				}
				return true;
			},
		});

		// Broadcast send: Send message in all views that can send
		this.addCommand({
			id: "broadcast-send",
			name: t("commands.broadcastSend"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					void this.broadcastSend();
				}
				return true;
			},
		});

		// Broadcast cancel: Cancel operation in all views
		this.addCommand({
			id: "broadcast-cancel",
			name: t("commands.broadcastCancel"),
			checkCallback: (checking: boolean) => {
				if (!this.hasOpenChatView()) return false;
				if (!checking) {
					void this.broadcastCancel();
				}
				return true;
			},
		});
	}

	/**
	 * Copy the focused tab's prompt to all other tabs across all views.
	 */
	private broadcastPrompt(): void {
		const allTabs = this.viewRegistry.getAllTabHandles();
		if (allTabs.length === 0) {
			new Notice(t("notices.noChatTabsOpen"));
			return;
		}

		const inputState = this.viewRegistry.toFocused((v) =>
			v.getInputState(),
		);
		if (
			!inputState ||
			(inputState.text.trim() === "" && inputState.files.length === 0)
		) {
			new Notice(t("notices.noPromptToBroadcast"));
			return;
		}

		const sourceTabId = this.viewRegistry.toFocused((v) =>
			v.getActiveTabId(),
		);
		const { targets: targetTabs, skippedQueued } =
			selectBroadcastPromptTargets(allTabs, sourceTabId ?? "");
		if (targetTabs.length === 0 && skippedQueued.length === 0) {
			new Notice(t("notices.noOtherTabsToBroadcast"));
			return;
		}

		for (const tab of targetTabs) {
			tab.setInputState(inputState);
		}
		// #82: report tabs skipped because they hold a committed queued message
		// (overwriting their composer would be data loss — narrowly overrides
		// F11 decision #4 for queued, not loose-draft, messages).
		const promptSkipNote =
			skippedQueued.length > 0
				? t("notices.broadcastSkipNote", { count: skippedQueued.length })
				: "";
		new Notice(
			t("notices.promptBroadcast", { count: targetTabs.length, skipNote: promptSkipNote }),
		);
	}

	/**
	 * Send the message in every tab that can send, across all views.
	 */
	private async broadcastSend(): Promise<void> {
		const allTabs = this.viewRegistry.getAllTabHandles();
		if (allTabs.length === 0) {
			new Notice(t("notices.noChatTabsOpen"));
			return;
		}

		const { targets: sendableTabs, skippedQueued } =
			selectBroadcastSendTargets(allTabs);
		if (sendableTabs.length === 0 && skippedQueued.length === 0) {
			new Notice(t("notices.noTabsReadyToSend"));
			return;
		}

		await Promise.allSettled(sendableTabs.map((t) => t.sendMessage()));
		// #82: a tab already holding a queued message is skipped (queue-of-one —
		// can't add a second), reported in the summary.
		const sendSkipNote =
			skippedQueued.length > 0
				? t("notices.broadcastSkipNote", { count: skippedQueued.length })
				: "";
		new Notice(
			t("notices.sentInTabs", { count: sendableTabs.length, skipNote: sendSkipNote }),
		);
	}

	/**
	 * Cancel the current operation in every tab, across all views.
	 */
	private async broadcastCancel(): Promise<void> {
		const allTabs = this.viewRegistry.getAllTabHandles();
		if (allTabs.length === 0) {
			new Notice(t("notices.noChatTabsOpen"));
			return;
		}

		await Promise.allSettled(allTabs.map((t) => t.cancelOperation()));
		new Notice(
			t("notices.cancelBroadcast", { count: allTabs.length }),
		);
	}

	async loadSettings() {
		// A genuine fresh install has no data.json yet → loadData() returns
		// null. This is the trigger for one-time first-run onboarding (Phase B
		// + Layer 3), the I299 fresh-install defaults and the I306 settings-
		// import offer. Existing users always have a data.json, so they are
		// never re-onboarded, their default agent is never overridden, and they
		// are never offered an import.
		const loaded = (await this.loadData()) as Record<
			string,
			unknown
		> | null;
		this.isFirstRun = loaded == null;
		this.isFreshInstall = this.isFirstRun;
		this.firstRunSettled = this.isFirstRun
			? new Promise<void>((resolve) => {
					this.settleFirstRun = resolve;
				})
			: Promise.resolve();
		const raw = loaded ?? {};
		let migratedSecrets = false;

		// The raw → typed mapping (incl. all legacy-field migrations) lives in
		// the pure normalizeRawSettings (settings-normalizer.ts) so the import
		// adapter can reuse the exact same logic. Secret side-effects are
		// injected via the migrateKey callback so the normalizer stays pure.
		this.settings = normalizeRawSettings(
			raw,
			DEFAULT_SETTINGS,
			(
				defaultSecretId,
				fallbackSecretId,
				currentSecretId,
				legacyApiKey,
				agentLabel,
			) =>
				this.migrateLegacyApiKey(
					defaultSecretId,
					fallbackSecretId,
					currentSecretId,
					legacyApiKey,
					agentLabel,
					() => {
						migratedSecrets = true;
					},
				),
			// I269: a corrupt saved-session entry is dropped and logged.
			(message, entry) => getLogger().warn(message, entry),
		);

		// I299/I300: fresh-install-only defaults – vertical tabs, and the
		// running version marked as seen so new users get no "What's new"
		// card. Applied before both saves below, so the first data.json
		// already carries them. Existing installs skip this and keep the
		// normalizer defaults.
		if (this.isFirstRun) {
			this.settings = applyFreshInstallDefaults(
				this.settings,
				this.manifest.version,
			);
		}

		this.ensureDefaultAgentId();

		// I536 D4: carry the 2.5.x global Auto-allow over once per device. The
		// marker lives in this vault's localStorage, which Sync never copies,
		// so a 2.5.x device writing the legacy key back can't re-run it here.
		const isKiroAgent = (id: string) => isKiroLaunchAgent(this.settings, id);
		const carry = carryOverLegacyAutoAllow(
			raw,
			this.settings,
			this.app.loadLocalStorage(AUTO_ALLOW_CARRIED_OVER_KEY) === true,
			isKiroAgent,
		);
		this.settings = carry.settings;
		if (carry.markNow) {
			this.app.saveLocalStorage(AUTO_ALLOW_CARRIED_OVER_KEY, true);
		}
		if (carry.changed) {
			new Notice(t("notices.autoAllowCarriedOverGlobal"), 10000);
		}

		// I544 P5 item 7: a file with no boolean `globalAutoAllow` (an upgrade
		// from 2.6.0, or a 2.6.0 device saved last, which drops the key)
		// recomputes it from the mirrored per-agent flags, read after the
		// carry-over. The Notice shows only when that turns it on and this
		// device hadn't seen it on.
		let globalAutoAllowRecomputed = false;
		if (typeof raw.globalAutoAllow !== "boolean") {
			const on = globalAutoAllowFromAgentFlags(this.settings, isKiroAgent);
			const seen = this.app.loadLocalStorage(GLOBAL_AUTO_ALLOW_SEEN_KEY) === true;
			this.settings = { ...this.settings, globalAutoAllow: on };
			globalAutoAllowRecomputed = true;
			if (on && !seen && !carry.changed) {
				new Notice(t("notices.globalAutoAllowMigrated"), 10000);
			}
		}
		this.app.saveLocalStorage(GLOBAL_AUTO_ALLOW_SEEN_KEY, this.settings.globalAutoAllow);

		// One-shot context-note migration notice (Decision #20). Recomputed
		// here (pure, deterministic on raw) because the notice is a load-time
		// side effect that must NOT fire from the import adapter path.
		const ctxMig = migrateContextNoteSettings(raw, DEFAULT_SETTINGS);
		if (ctxMig.shouldShowNotice) {
			new Notice(
				t("notices.contextStripMigration"),
				10000,
			);
			this.settings.migrationNoticeShown = true;
			await this.saveSettings();
		}

		// D1: persist the one-time Kiro engine reset so it never runs again.
		const kiroEngineMigrated = raw.kiroEngineDefaultMigrated !== true;

		if (migratedSecrets || kiroEngineMigrated || carry.changed || globalAutoAllowRecomputed) {
			await this.saveSettings();
		}
	}

	async saveSettings() {
		// I536 D4: the legacy global key is written as false, so a 2.5.x device
		// that reads this file stops auto-allowing and a later upgrade there
		// finds nothing to carry over. 2.6.0 never reads it except in the
		// one-time carry-over.
		await this.saveData({ ...this.settings, autoAllowPermissions: false });
		// I544 P5 item 7: the one owner of the seen value; every settings write
		// reaches disk here.
		this.app.saveLocalStorage(GLOBAL_AUTO_ALLOW_SEEN_KEY, this.settings.globalAutoAllow);
	}

	async saveSettingsAndNotify(nextSettings: AgentClientPluginSettings) {
		await this.settingsService.updateSettings(nextSettings);
	}

	/** Build the available settings-import sources with this plugin's deps. */
	private createImportSources(): ImportSource[] {
		return createImportSources({
			app: this.app,
			migrateKey: (
				defaultSecretId,
				fallbackSecretId,
				currentSecretId,
				legacyApiKey,
				agentLabel,
			) =>
				this.migrateLegacyApiKey(
					defaultSecretId,
					fallbackSecretId,
					currentSecretId,
					legacyApiKey,
					agentLabel,
					() => {
						/* import persists via updateSettings; no flag needed */
					},
				),
			// I495: the import merges only what the source set over these.
			getCurrentSettings: () => this.settingsService.getSnapshot(),
			// I498: read the default first-run detection is about to write.
			waitForFirstRunDefault: () => this.firstRunSettled,
		});
	}

	/**
	 * I495 (spec 2c): set when an import wrote a default agent, so first-run
	 * onboarding still waiting on agent detection doesn't replace it.
	 */
	private importWroteDefault = false;

	/**
	 * Apply an import slice. The flag is set before the save is awaited, so a
	 * detection that resolves during the flush already sees it.
	 */
	async applyImportedSettings(
		slice: Partial<AgentClientPluginSettings>,
	): Promise<void> {
		if ("defaultAgentId" in slice) this.importWroteDefault = true;
		// D5: importing settings trips the one-time setup latch, so
		// "Import settings" relocates from Top matter to Advanced.
		await this.settingsService.updateSettings({
			...slice,
			hasCompletedSetup: true,
		});
	}

	/** Open the import-settings dialog (used by the command + settings button). */
	openImportSettingsModal(): void {
		new ImportSettingsModal(
			this.app,
			this.createImportSources(),
			(slice) => this.applyImportedSettings(slice),
		).open();
	}

	/**
	 * Fresh-install-only, one-shot offer to import settings from another agent
	 * plugin. Existing installs are never offered (I306) and skip detection
	 * entirely. Fail-soft; on a fresh install, shows a sticky, dismissible
	 * Notice only when a source is detected, and sets the one-shot guard so it
	 * is never shown twice.
	 */
	private async maybeOfferSettingsImport(): Promise<void> {
		if (
			!mayOfferSettingsImport({
				isFreshInstall: this.isFreshInstall,
				offerShown: this.settings.settingsImportOfferShown === true,
			})
		)
			return;
		try {
			const detected = await firstDetectedSource(
				this.createImportSources(),
			);
			// Nothing to offer. Later launches aren't fresh installs, so this
			// install is never offered; manual import stays available.
			if (!detected) return;
			const notice = new Notice(
				t("notices.importSettingsFound", { plugin: detected.displayName }),
				0,
			);
			notice.containerEl.addClass("agent-client-import-notice");
			notice.containerEl.addEventListener("click", () => {
				notice.hide();
				this.openImportSettingsModal();
			});
			this.settings.settingsImportOfferShown = true;
			await this.saveSettings();
		} catch (error) {
			getLogger().warn(
				"settings-import offer failed:",
				error,
			);
		}
	}

	/**
	 * Which configured agents' commands resolve, login-shell aware (inherits
	 * the I01 shim-resolution fix). Delegates to the first-run facts store, so
	 * onboarding, the landing picker and the first-run card share one probe
	 * per detection epoch. Fail-soft: a probe error yields an empty set rather
	 * than rejecting.
	 */
	detectAgents(): Promise<Set<string>> {
		return this.requireFirstRunStore().detectAgents();
	}

	/** The first-run facts store's current snapshot (synchronous). */
	firstRunFacts(): FirstRunSnapshot {
		return this.requireFirstRunStore().getSnapshot();
	}

	/** Start the facts a first-run card needs, when none exist or run. */
	ensureFirstRunFacts(): void {
		this.requireFirstRunStore().ensure();
	}

	/** Subscribe to first-run store changes; returns the unsubscribe. */
	onFirstRunFactsChange(listener: () => void): () => void {
		return this.requireFirstRunStore().subscribe(listener);
	}

	/** Start a first-run setup step (Add connector, Install, Use default). */
	startFirstRunSetup(agentId: string, action: SetupAction): void {
		this.requireFirstRunStore().startSetup(agentId, action);
	}

	/** The first-run store (created in onload, before any view mounts). */
	getFirstRunStore(): FirstRunStore {
		return this.requireFirstRunStore();
	}

	private requireFirstRunStore(): FirstRunStore {
		if (!this.firstRunStore) {
			throw new Error("first-run store used before onload");
		}
		return this.firstRunStore;
	}

	/**
	 * Invalidate the detection caches so the next probe runs fresh (a new
	 * detection epoch). The store calls it after a settled Settings edit and
	 * after its own setup steps, and the card's Re-detect goes through it, so
	 * the first-run card and the send block clear without a reload.
	 */
	clearAgentDetectionCache(origin?: string): void {
		this.requireFirstRunStore().clear(origin);
	}

	/**
	 * Build the first-run store over the raw, uncached probes. Each probe
	 * reads the smoke markers first (inert in normal installs) and resolves
	 * commands with the PATH the spawn builds for that agent (§ 1).
	 */
	private createFirstRunStore(): FirstRunStore {
		return createFirstRunStore({
			probeReady: (onResult) => this.probeInstalledAgents(onResult),
			probeCliOnly: (ready) => this.probeCliOnly(ready),
			probeNode: () => this.probeNode(),
			probePathMissing: () => this.probePathMissing(),
			getSettings: () => this.settingsService.getSnapshot(),
			updateSettings: (updates) =>
				this.settingsService.updateSettings(updates),
			subscribeSettings: (listener) =>
				this.settingsService.subscribe(listener),
			install: (agentId) => this.runFirstRunInstall(agentId),
			defaultCommandFor: (agentId) =>
				builtInAgentSettings(DEFAULT_SETTINGS).find(
					(a) => a.id === agentId,
				)?.command ?? null,
			notifyDefaultAgent: (agentId) => {
				const name =
					getAvailableAgentsFromSettings(this.settings).find(
						(a) => a.id === agentId,
					)?.displayName ?? agentId;
				new Notice(t("firstRun.notice.defaultAgent", { agent: name }));
			},
			setTimer: (fn, ms) => window.setTimeout(fn, ms),
			clearTimer: (id) => window.clearTimeout(id),
		});
	}

	/**
	 * Smoke-test markers in the plugin dir (`DETECTION_MARKER_FILES`): files
	 * that never exist in normal installs, so the first-run card's states are
	 * smoke-testable on a machine that DOES have agents installed, without
	 * uninstalling anything. Vault-scoped; smoke tooling creates them. An
	 * unreadable marker counts as absent.
	 */
	private async readDetectionMarkers(): Promise<DetectionMarkers> {
		const files: Partial<Record<DetectionMarkerFile, string>> = {};
		const adapter = this.app.vault.adapter;
		await Promise.all(
			DETECTION_MARKER_FILES.map(async (name) => {
				const path = `${this.manifest.dir}/${name}`;
				try {
					if (await adapter.exists(path)) {
						files[name] = await adapter.read(path);
					}
				} catch {
					/* inert — treat as absent */
				}
			}),
		);
		return parseDetectionMarkers(files);
	}

	/**
	 * The search PATH and node dir the spawn would use for this agent, for
	 * detection (login-shell PATH excluded: the probe shell sources the same
	 * profile). Empty in WSL mode, where the probe keeps today's lookup.
	 */
	private async agentSearch(
		agentId: string | null,
	): Promise<{ searchPath?: string; nodeDir?: string }> {
		const store = this.requireFirstRunStore();
		const inputs =
			agentId === null
				? store.globalSearchInputs()
				: store.searchInputsFor(agentId);
		if (inputs.wslMode) return {};
		return {
			searchPath: await buildAgentSearchPath(inputs, {
				includeShellPath: false,
			}),
			nodeDir: resolveNodeDirectory(inputs.nodePath),
		};
	}

	/**
	 * Settings Auto-detect's search inputs (I407): a built-in agent's row by
	 * its settings key, or the Node.js row (`null`). Read at click time.
	 */
	autoDetectSearchInputs(key: BuiltInAgentKey | null): AgentSearchInputs {
		return this.requireFirstRunStore().autoDetectInputs(
			key === null ? null : this.settings[key].id,
		);
	}

	/**
	 * Probe which configured agents are found — built-in AND custom.
	 *
	 * Candidates come from {@link buildAgentDetectionCandidates}, the single
	 * enumeration source shared with the landing picker, so a configured agent
	 * can never be dropped from the detection-gated picker (I171). Do NOT
	 * reintroduce a hardcoded built-in-only list here — that was the I171 bug
	 * and is the same class as I167.
	 *
	 * Each agent resolves with its own spawn PATH, an absolute command must
	 * exist (not in WSL mode), and each answer reports as it lands. Markers:
	 * `.force-no-agents` (nothing found, wins), `.force-cli-only` (its listed
	 * ids found), `.force-slow-detect` (2 s delay first).
	 */
	private async probeInstalledAgents(
		onResult: (agentId: string, found: boolean) => void,
	): Promise<Set<string>> {
		// Each detection round (startup, Re-detect, a settled Settings edit,
		// the check after a setup step) re-reads the Windows registry PATH
		// once, so an agent installed while Obsidian runs is found (I390).
		// The round's other probes reuse that read; a failed read keeps the
		// last good one. No-op off Windows.
		getFullWindowsPath({ fresh: true });
		const markers = await this.readDetectionMarkers();
		if (markers.slowDetect) {
			await new Promise<void>((r) => window.setTimeout(r, 2000));
		}
		const candidates: AgentCandidate[] = await Promise.all(
			buildAgentDetectionCandidates(this.settings).map(async (c) => ({
				...c,
				...(await this.agentSearch(c.id)),
			})),
		);
		return detectReadyAgents(candidates, {
			markers,
			checkExistence: !this.settings.windowsWslMode,
			onResult,
		});
	}

	/** The built-ins as the first-run probes see them. */
	private firstRunProbeAgents(): Promise<FirstRunProbeAgent[]> {
		return Promise.all(
			BUILT_IN_AGENT_KEYS.map(async (key) => {
				const agent = this.settings[key];
				return {
					id: agent.id,
					configured: agent.command,
					defaultCommand: DEFAULT_SETTINGS[key].command,
					cliProbe: BUILTIN_AGENT_INSTALLS.find((a) => a.id === agent.id)
						?.cliProbe,
					...(await this.agentSearch(agent.id)),
				};
			}),
		);
	}

	/** Built-ins whose CLI is found without their connector (`cliOnly`). */
	private async probeCliOnly(ready: ReadonlySet<string>): Promise<Set<string>> {
		return detectCliOnlyAgents({
			agents: await this.firstRunProbeAgents(),
			ready,
			wslMode: this.settings.windowsWslMode,
			markers: await this.readDetectionMarkers(),
		});
	}

	/** Whether `npm` resolves, with the global search inputs (`.force-no-node`). */
	private async probeNode(): Promise<boolean> {
		return detectNodeAvailable({
			wslMode: this.settings.windowsWslMode,
			markers: await this.readDetectionMarkers(),
			...(await this.agentSearch(null)),
		});
	}

	/** Built-ins whose absolute command is missing (`.force-path-missing`). */
	private async probePathMissing(): Promise<Map<string, PathMissingFact>> {
		return detectPathMissingAgents({
			agents: await this.firstRunProbeAgents(),
			wslMode: this.settings.windowsWslMode,
			markers: await this.readDetectionMarkers(),
		});
	}

	/**
	 * The card's Add connector / Install: `npm install -g` with the store's
	 * global search inputs, so `npm` resolves as the `npm` probe did.
	 * `.force-install-ok` succeeds after 1.5 s without running npm.
	 */
	private async runFirstRunInstall(agentId: string): Promise<InstallResult> {
		const markers = await this.readDetectionMarkers();
		if (markers.installOk) {
			await new Promise<void>((r) => window.setTimeout(r, 1500));
			return { ok: true, exitCode: 0 };
		}
		const pkg = BUILTIN_AGENT_INSTALLS.find((a) => a.id === agentId)?.npmPackage;
		if (!pkg) return { ok: false, exitCode: null, message: "" };
		return installAgent(pkg, {
			searchInputs: this.requireFirstRunStore().globalSearchInputs(),
		});
	}

	/**
	 * First-run onboarding, run once on a true fresh install (no data.json
	 * yet), deferred to onLayoutReady so the login-shell agent probes stay
	 * off the critical load path.
	 *
	 *  - Phase B: detect which known agents are installed and set the default
	 *    to the highest-priority one that resolves
	 *    (kiro → claude → codex → gemini); keep claude-code-acp when none
	 *    resolve.
	 *  - Layer 3: auto-open the chat panel exactly once so a new user lands
	 *    in the UI without hunting for the ribbon icon.
	 *
	 * Fail-soft and self-clearing: persists settings so isFirstRun is false
	 * on every later launch. Existing users have a data.json, so isFirstRun
	 * is false for them — their default agent is never overridden and the
	 * panel is never force-opened.
	 */
	private async maybeFirstRunOnboarding(): Promise<void> {
		if (!this.isFirstRun) return;
		this.isFirstRun = false; // re-entrancy guard within a session

		try {
			try {
				// I495 (2c): write through the settings service after detection,
				// never onto the object read before the await, and not at all
				// when an import wrote a default meanwhile.
				const detected = await resolveFirstRunDefaultAgent(
					() => this.detectAgents(),
					this.settings.defaultAgentId,
					() => this.importWroteDefault,
				);
				if (detected !== null) {
					await this.settingsService.updateSettings({
						defaultAgentId: detected,
					});
				}
			} finally {
				// I498: before the panel opens, so the import dialog doesn't
				// also wait for it.
				this.settleFirstRun();
			}

			// Layer 3 — land the new user in the UI exactly once.
			await this.activateView();
		} catch (error) {
			getLogger().warn(
				"first-run onboarding failed:",
				error,
			);
		}
	}

	/**
	 * Migrate legacy plaintext apiKey (v0.10.x) to secretStorage.
	 *
	 * Returns the secretId to use for this agent.
	 *
	 * Behavior:
	 * - If apiKeySecretId is already set, return it as-is. If a legacy
	 *   plaintext apiKey still lingers in data.json (orphaned from prior
	 *   experimental state), trigger onMigrate to schedule a save that
	 *   cleans it up.
	 * - If legacy apiKey is empty, return empty string (no migration needed).
	 * - Otherwise, migrate to secretStorage:
	 *   - Use defaultSecretId (e.g. "claude-api-key") for cross-plugin sharing.
	 *   - On collision (defaultSecretId exists with a different value, e.g.
	 *     from another plugin), fall back to fallbackSecretId
	 *     (e.g. "agent-client-claude-api-key") to preserve the user's key
	 *     and notify them.
	 *
	 * This method is for upgrading from v0.10.x or experimental builds and
	 * can be removed in a future major version once we're confident no
	 * users have legacy plaintext apiKey fields in data.json.
	 */
	private migrateLegacyApiKey(
		defaultSecretId: string,
		fallbackSecretId: string,
		currentSecretId: string,
		legacyApiKey: string,
		agentLabel: string,
		onMigrate: () => void,
	): string {
		const trimmed = legacyApiKey.trim();

		// Already migrated
		if (currentSecretId.length > 0) {
			// Clean up orphaned plaintext apiKey if still in data.json
			if (trimmed.length > 0) {
				onMigrate();
			}
			return currentSecretId;
		}

		if (trimmed.length === 0) {
			return "";
		}

		const existing = this.app.secretStorage.getSecret(defaultSecretId);

		if (existing === null) {
			// No collision — create the secret with the preferred ID
			this.app.secretStorage.setSecret(defaultSecretId, trimmed);
			new Notice(
				t("notices.apiKeyMigrated", { agent: agentLabel, secretId: defaultSecretId }),
			);
			onMigrate();
			return defaultSecretId;
		}

		if (existing === trimmed) {
			// Idempotent re-migration (same value already stored)
			onMigrate();
			return defaultSecretId;
		}

		// Collision: defaultSecretId exists with a different value (likely
		// another plugin). Fall back to a plugin-prefixed ID to preserve
		// the user's key without overwriting other plugins' secrets.
		this.app.secretStorage.setSecret(fallbackSecretId, trimmed);
		new Notice(
			t("notices.apiKeyMigratedFallback", { defaultId: defaultSecretId, agent: agentLabel, fallbackId: fallbackSecretId }),
		);
		onMigrate();
		return fallbackSecretId;
	}

	/**
	 * Fetch the latest stable release version from GitHub.
	 */
	private async fetchLatestStable(): Promise<string | null> {
		const data = await fetchJson<{ tag_name?: string }>(
			"https://api.github.com/repos/donivatamazondotcom/obsidian-agent-console/releases/latest",
		);
		return data.tag_name ? semver.clean(data.tag_name) : null;
	}

	/**
	 * Fetch the latest prerelease version from GitHub.
	 */
	private async fetchLatestPrerelease(): Promise<string | null> {
		const releases = await fetchJson<
			Array<{
				tag_name: string;
				prerelease: boolean;
			}>
		>(
			"https://api.github.com/repos/donivatamazondotcom/obsidian-agent-console/releases",
		);

		// Find the first prerelease (releases are sorted by date descending)
		const latestPrerelease = releases.find((r) => r.prerelease);
		return latestPrerelease
			? semver.clean(latestPrerelease.tag_name)
			: null;
	}

	/**
	 * Check for plugin updates. Runs once per plugin load — every chat tab
	 * calls this on mount and they all share one result (one fetch, one
	 * notice). See services/plugin-update-check.ts.
	 */
	private pluginUpdateCheck = createPluginUpdateCheck({
		currentVersion: () => this.manifest.version,
		fetchLatestStable: () => this.fetchLatestStable(),
		fetchLatestPrerelease: () => this.fetchLatestPrerelease(),
		notify: (message) => new Notice(message),
		now: () => Date.now(),
		loadCache: () => this.settings.pluginUpdateCheck,
		saveCache: (pluginUpdateCheck) =>
			this.settingsService.updateSettings({ pluginUpdateCheck }),
		warn: (message, error) => getLogger().warn(message, error),
	});

	checkForUpdates(): Promise<boolean> {
		return this.pluginUpdateCheck();
	}

	ensureDefaultAgentId(): void {
		const availableIds = this.collectAvailableAgentIds();
		if (availableIds.length === 0) {
			this.settings.defaultAgentId = DEFAULT_SETTINGS.claude.id;
			return;
		}
		if (!availableIds.includes(this.settings.defaultAgentId)) {
			this.settings.defaultAgentId = availableIds[0];
		}
	}

	private collectAvailableAgentIds(): string[] {
		const ids = new Set<string>(builtInAgentIds(this.settings));
		for (const agent of this.settings.customAgents) {
			if (agent.id && agent.id.length > 0) {
				ids.add(agent.id);
			}
		}
		return Array.from(ids);
	}
}
