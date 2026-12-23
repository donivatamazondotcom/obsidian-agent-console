import {
	collectHelperTitleWrites,
	decideNotLiveHelperOpen,
	deriveHelperParent,
	parseSpawnedBy,
} from "../resolvers/helper-tab";
import {
	FileSystemAdapter,
	ItemView,
	WorkspaceLeaf,
	Menu,
	Notice,
	Scope,
	getAllTags,
	type MenuItem,
} from "obsidian";
import type { UnsentDiscardDecision } from "../resolvers/unsent-discard";
import {
	type ClosedTabRecord,
	closedRecordFor,
	closingPortsFor,
	reopenableCount,
} from "../services/recently-closed-stack";
import {
	type BulkCloseKind,
	deriveBulkClosePlan,
	deriveBulkCloseTargets,
} from "../resolvers/bulk-close-targets";
import {
	type GroupReopenDeps,
	createGroupReopener,
} from "../services/group-reopen";
import { registerOpenMenu, showMenuAtEvent } from "../utils/menu-registry";
import {
	focusActiveTabComposer,
	scheduleComposerRefocus,
	scheduleViewRefocus,
} from "./composer-focus";
import { commitTabRename } from "./tab-rename";
import { runLiveHelperOpen } from "./helper-open";
import { applyComposerFocus } from "../resolvers/composer-focus";
import type {
	IChatViewContainer,
	IChatTabHandle,
	ChatViewType,
	SessionHolder,
	HelperParent,
	SessionKeeper,
} from "../services/view-registry";
import { decideReopenJoin } from "../resolvers/reopen-join";
import type { KeptFacts } from "../resolvers/reopen-join";
import * as React from "react";
const { useEffect, useMemo, useCallback, useRef, useState } = React;
import { createRoot, Root } from "react-dom/client";

import type AgentClientPlugin from "../plugin";
import type { ChatInputState, ChatMessage } from "../types/chat";
import type { ContextNote } from "../types/context";
import type {
	TabInfo,
	TabState,
	PerLeafTabState,
	PersistedTabInfo,
	SpawnedBy,
} from "../types/tab";
import type { NewTabPromptOpts, QuickPrompt } from "../types/quick-prompt";
import type { QuickPromptGesture } from "../services/quick-prompts-logic";

// Utility imports
import { getLogger, Logger } from "../utils/logger";
import {
	countClosingHelpers,
	planCloseConfirm,
	requestBulkClose,
} from "../utils/close-confirm";

// Context imports
import { ChatContextProvider } from "./ChatContext";

// Component imports
import { ChatPanel, type ChatPanelCallbacks } from "./ChatPanel";
import { TabBar, type TabBarProps } from "./TabBar";
import { TabRail } from "./TabRail";
import { TabsLayout, useTabDisplay } from "./TabsLayout";
import { useWhatsNewNotice } from "./WhatsNewCard";
import { ZeroTabLanding } from "./ZeroTabLanding";
import { TabErrorBoundary } from "./TabErrorBoundary";
import { EditTitleModal } from "./SessionHistoryModal";
import { CorruptionRecoveryModal } from "./CorruptionRecoveryModal";
import { ConfirmCloseModal } from "./ConfirmCloseModal";
import { ConfirmHelperCloseModal } from "./ConfirmHelperCloseModal";
import {
	type BulkCloseSummary,
	ConfirmBulkCloseModal,
} from "./ConfirmBulkCloseModal";

// Hook imports
import {
	useTabManager,
	truncateLabel,
	suffixOnCollision,
} from "../hooks/useTabManager";
import {
	useTabPersistence,
	type TabPersistenceStorage,
} from "../hooks/useTabPersistence";
import { useUnseenPersistence } from "../hooks/useTabUnseen";
import { buildRestoredUnseenByTabId } from "../resolvers/tab-unseen";
import { deriveHelperTitle } from "../resolvers/helper-tray";
import { useRecentlyClosedTabs } from "../hooks/useRecentlyClosedTabs";
import { useLandingHistoryModal } from "../hooks/useLandingHistoryModal";
import { useOpenChatBridge } from "../hooks/useOpenChatBridge";
import {
	findSessionHolderTab,
	planHistoryOpen,
	tabBoundSessionId,
} from "../resolvers/chat-target";
import { runChatLinkCopy } from "../services/chat-link-copy";
import type { OpenChatBridge, OpenRecordResult } from "../types/chat-link";
import type { ChatId, SavedSessionInfo } from "../types/session";
import { FirstRunCardView, useFirstRunCard, useFirstRunFacts } from "./FirstRunCard";
import { useWhatsNewHold } from "../hooks/useWhatsNewHold";
import { deriveAgentPickerOptions } from "../resolvers/agent-picker-options";
import { resolveInitialAgentId } from "../resolvers/resolveInitialAgentId";
import { parseSessionEngine } from "../resolvers/session-engine";
import { deriveRestoreTabLabel } from "../resolvers/session-title";
import { defaultSessionTitle } from "../utils/format-session-title";
import {
	resolveSeededMessages,
	resolveSeededContextNotes,
} from "../utils/restored-tab-content";

// Service imports
import { VaultService } from "../services/vault-service";
import {
	applyRecordIdReport,
	buildTabIdentitySignature,
	clearHelperSessionEntries,
	clearTabSessionEntries,
	getCurrentAgent,
	resolveRecordIdForSave,
} from "../services/session-helpers";
import { decideAiRenameNotice } from "../resolvers/ai-rename-notice";
import { decideAiTitleApply } from "../resolvers/ai-title-apply";
import {
	buildClosedLeafRecord,
	resolveMountRestore,
} from "../services/recently-closed-stack";
import {
	matchPromptsForNote,
	type NoteMatchContext,
} from "../services/quick-prompts-logic";
import type { AcpClient, HelperEvent, UnownedWorkingEvent } from "../acp/acp-client";
import { findSessionRecord, isHelperRecordStale } from "../services/session-record";
import {
	helperLinkRecordWrite,
	writeHelperLinkRecord,
} from "../services/helper-link-record";
import { VIEW_TYPE_CHAT } from "./chat-view-type";
import { useTabListPanel } from "./useTabListPanel";
import {
	TabListModal,
	createTabSnapshotSource,
	waitForTabListAnchor,
} from "./TabListModal";
import { resolveCwdForAgent } from "../services/session-helpers";
import { useHolderSignal } from "../hooks/useHolderSignal";
import { isSameDirectory } from "../utils/platform";
import { t } from "../i18n";
import { useDayStoreRegistration } from "./TimeStamp";

// VIEW_TYPE_CHAT is defined in ./chat-view-type (I157) and re-exported here so
// existing importers of `{ VIEW_TYPE_CHAT } from "./ui/ChatView"` keep working.
export { VIEW_TYPE_CHAT };

/**
 * Debounce for persisting unsent draft text. Long enough to avoid a save per
 * keystroke, short enough that a draft reaches disk well before a typical
 * quit/close. The active tab's draft has no other reliable save trigger (tab
 * events save tabs you leave; flushSave at quit races with app exit), so this
 * is what makes "type → restart → draft restored" work. (Draft persistence.)
 */
const DRAFT_SAVE_DEBOUNCE_MS = 800;

// ============================================================================
// TabPanel — per-tab wrapper that memoizes context value
// ============================================================================

/**
 * Wrapper component for each tab that memoizes the ChatContextProvider value.
 * Without this, every ChatComponent re-render creates a new context value object
 * for every tab, causing all ChatPanel instances to re-render unnecessarily.
 * This was the root cause of I7 (context note toggle stops working after first use).
 */
function TabPanel({
	plugin,
	acpClient,
	vaultService,
	children,
}: {
	plugin: AgentClientPlugin;
	acpClient: AcpClient;
	vaultService: VaultService;
	children: React.ReactNode;
}) {
	const contextValue = useMemo(
		() => ({
			plugin,
			acpClient,
			vaultService,
			settingsService: plugin.settingsService,
		}),
		[plugin, acpClient, vaultService],
	);

	return (
		<ChatContextProvider value={contextValue}>
			{children}
		</ChatContextProvider>
	);
}

// ============================================================================
// Helpers — tab persistence
// ============================================================================

/**
 * Synchronously read this leaf's persisted tab state from plugin settings.
 * Returns null if no state exists or the setting is disabled.
 */
export function readPersistedLeafState(
	plugin: AgentClientPlugin,
	leafId: string,
): PerLeafTabState | null {
	if (!plugin.settings.restoreTabsOnStartup) return null;
	const all = plugin.settings.perLeafTabStates;
	if (!Array.isArray(all)) return null;
	const entry = all.find((s) => s.leafId === leafId);
	if (!entry) return null;
	// Validate the entry has the required shape (tabs array with valid records)
	if (!Array.isArray(entry.tabs) || typeof entry.activeTabId !== "string") {
		return null; // Corruption — caller detects via hasCorruptedLeafState
	}
	for (const t of entry.tabs) {
		if (
			typeof t?.tabId !== "string" ||
			typeof t?.agentId !== "string" ||
			typeof t?.label !== "string"
		) {
			return null;
		}
	}
	return entry;
}

/**
 * Detect if there's a raw entry for this leaf that exists but failed
 * validation in readPersistedLeafState. Used to trigger the corruption
 * Notice (T16).
 */
export function hasCorruptedLeafState(
	plugin: AgentClientPlugin,
	leafId: string,
): boolean {
	if (!plugin.settings.restoreTabsOnStartup) return false;
	const all = plugin.settings.perLeafTabStates;
	if (!Array.isArray(all)) return false;
	// Check if there's a raw entry with matching leafId
	const rawEntry = all.find(
		(s) =>
			typeof s === "object" &&
			s !== null &&
			(s as unknown as Record<string, unknown>).leafId === leafId,
	);
	if (!rawEntry) return false;
	// If readPersistedLeafState would return null for this entry, it's corrupted
	return readPersistedLeafState(plugin, leafId) === null;
}

/**
 * Read a persisted tab's "still has its default name" flag at the restore
 * edge. Absent (tabs saved before the flag existed) is false with no log; a
 * non-boolean is logged and read as false. Never fails the tab set.
 */
function readLabelIsDefault(p: PersistedTabInfo): boolean {
	const raw: unknown = (p as unknown as Record<string, unknown>).labelIsDefault;
	if (raw === undefined || raw === false) return false;
	if (raw === true) return true;
	getLogger().warn("[ChatView] Dropped invalid labelIsDefault on tab:", raw);
	return false;
}

/**
 * Convert persisted tab records to runtime TabInfo[].
 * Restored tabs start in "disconnected" state per spec § Restore.
 */
export function persistedToRuntime(persisted: PersistedTabInfo[]): TabInfo[] {
	return persisted.map((p) => {
		const tab: TabInfo = {
			tabId: p.tabId,
			agentId: p.agentId,
			origin: "restored",
			label: p.label,
			labelIsCustom: p.labelIsCustom ?? false,
			labelIsDefault: readLabelIsDefault(p),
			state: "disconnected",
			createdAt: new Date(),
		};
		const spawnedBy = readSpawnedBy(p);
		if (spawnedBy) tab.spawnedBy = spawnedBy;
		return tab;
	});
}

/**
 * b4 §9: a helper tab's mark at the restore edge, through the write edge's
 * parser. Absent is no mark, with no log; an invalid value, or a mark on a
 * tab with no saved session, is logged and dropped. Never fails the tab set.
 */
function readSpawnedBy(p: PersistedTabInfo): SpawnedBy | undefined {
	const raw: unknown = (p as unknown as Record<string, unknown>).spawnedBy;
	const warn = (bad: unknown) =>
		getLogger().warn("[ChatView] Dropped invalid spawnedBy on tab:", bad);
	const spawnedBy = parseSpawnedBy(raw, warn);
	if (spawnedBy && !p.sessionId) {
		warn(raw);
		return undefined;
	}
	return spawnedBy;
}

/** What a view does with a `linked` helper event ([[Agent-Spawned Sessions]] §1, §2). */
export type HelperLinkPlan =
	| {
			kind: "attach-in-place";
			holder: SessionHolder;
			spawnedBy: SpawnedBy;
			/** The user's rename of the helper's record, for the tab it marks. */
			renamedTitle: string | null;
	  }
	| {
			/**
			 * b3 §1: no tab holds the helper, so none opens; its history
			 * record is created (or marked stale) through `SessionStore`.
			 */
			kind: "record";
			/** The engine's title, or "Helper of ‹parent tab label›". */
			title: string;
	  }
	| {
			/**
			 * [[Helper adapter architecture]] § Records: the helper isn't
			 * revivable, so no `helperOf` record and no attach in place.
			 */
			kind: "skip";
	  };

/**
 * One tab per helper, on every link: a tab holding the helper ID in any
 * view is attached in place; otherwise no tab opens (b3 §1) and the
 * helper's record is titled with the engine's title, or "Helper of
 * ‹parent tab label›" before one arrives. A record the user renamed keeps
 * its title (`recordHelperLink` never overwrites one).
 */
export function planHelperLink(input: {
	holder: SessionHolder | null;
	parent: { tabId: string; sessionId: string; label: string };
	title: string | null;
	/** The helper record's title when the user renamed it (`titleIsCustom`). */
	renamedTitle?: string | null;
	/** The helper's `revivable` trait; false writes nothing (§ Records). */
	revivable?: boolean;
}): HelperLinkPlan {
	if (input.revivable === false) return { kind: "skip" };
	const spawnedBy: SpawnedBy = {
		tabId: input.parent.tabId,
		sessionId: input.parent.sessionId,
		label: input.parent.label,
	};
	const renamed = input.renamedTitle?.trim() ? input.renamedTitle : null;
	if (input.holder) {
		return {
			kind: "attach-in-place",
			holder: input.holder,
			spawnedBy,
			renamedTitle: renamed,
		};
	}
	const title = input.title?.trim();
	return {
		kind: "record",
		title: title
			? title
			: t("chat.helperSessions.defaultLabel", { parent: input.parent.label }),
	};
}

/** b3 §2 steps 2–3: where an on-demand helper tab goes and its label. */
export function planHelperTabOpen(input: {
	parentTab: { tabId: string; label: string };
	parentSessionId: string;
	/** The helper's session ID (the title rule's short-ID step). */
	helperSessionId: string;
	/** The helper's history record, when one exists. */
	record: { title?: string; titleIsCustom?: boolean } | null;
	/** The engine's title for the helper on the parent's connection. */
	engineTitle: string | null;
}): {
	label: string;
	labelIsCustom: boolean;
	insertAfter: string;
	spawnedBy: SpawnedBy;
} {
	// Custom only when the rule's first step chose the title: the mark and a
	// non-empty record title (b3 delta-2 keeps today's meaning).
	const renamed =
		input.record?.titleIsCustom === true && !!input.record.title?.trim();
	return {
		label: deriveHelperTitle({
			sessionId: input.helperSessionId,
			engineTitle: input.engineTitle,
			record: input.record,
			fallback: t("chat.helperSessions.defaultLabel", { parent: input.parentTab.label }),
		}),
		labelIsCustom: renamed,
		insertAfter: input.parentTab.tabId,
		spawnedBy: {
			tabId: input.parentTab.tabId,
			sessionId: input.parentSessionId,
			label: input.parentTab.label,
		},
	};
}

/**
 * b3 §1 and [[Helper adapter architecture]] § Records: what the view does
 * at a helper's link. Exported, so the wiring (the `revivable` read and the
 * `skip` plan) is tested through the view's own step.
 */
export function runHelperLinked(
	emitterTabId: string,
	parentClient: AcpClient,
	event: HelperEvent,
	ports: {
		findHolderTabId: (sessionId: string) => string | null;
		tabs: () => readonly { tabId: string; label: string; agentId: string }[];
		savedSessions: () => SavedSessionInfo[];
		findSessionHolder: (id: string) => SessionHolder | null;
		sessionStore: Parameters<typeof writeHelperLinkRecord>[0];
		cwdFor: (tabId: string) => string | null | undefined;
	},
): void {
	if (event.kind !== "linked") return;
	// §1 recheck: the attach compares it after its own awaits.
	const parentGeneration = parentClient.getProcessGeneration();
	const parentTabId =
		ports.findHolderTabId(event.parentSessionId) ?? emitterTabId;
	const parentTab = ports.tabs().find((t) => t.tabId === parentTabId);
	if (!parentTab) return;
	// The local record that holds the helper's ID: its rename (§2
	// Label) for the tab an attach in place marks.
	const record = findSessionRecord(
		ports.savedSessions(),
		{ by: "sessionId", id: event.helperId },
	);
	const renamedTitle =
		record?.titleIsCustom === true ? (record.title ?? null) : null;
	const plan = planHelperLink({
		holder: ports.findSessionHolder(event.helperId),
		parent: {
			tabId: parentTabId,
			sessionId: event.parentSessionId,
			label: parentTab.label,
		},
		title: event.title,
		renamedTitle,
		revivable: parentClient.getHelperTraits(event.helperId)?.revivable,
	});
	// § Records: a helper that can't be loaded by ID gets no record.
	if (plan.kind === "skip") return;
	if (plan.kind === "attach-in-place") {
		plan.holder.attachHelper(parentClient, event.helperId, plan.spawnedBy, {
			parentGeneration,
			renamedTitle: plan.renamedTitle,
		});
	}
	// b3 §1: with no tab, the record lets "Open helper" and Session
	// History open the helper later; every link marks it stale.
	// b3 delta-3: an attach in place counts the link too.
	void writeHelperLinkRecord(
		ports.sessionStore,
		helperLinkRecordWrite(plan.kind, {
			helperId: event.helperId,
			parentSessionId: event.parentSessionId,
			agentId: parentTab.agentId,
			cwd: ports.cwdFor(parentTabId) ?? "",
			title: plan.kind === "attach-in-place" ? "" : plan.title,
		}),
	).catch((err: unknown) =>
		getLogger().warn("[ChatView] Helper record failed:", err),
	);
}

// [[Claude Code sub-agent tabs]] §6: moved to helper-open.ts, so the
// message rows' links can run it without importing this view.
export { runLiveHelperOpen } from "./helper-open";

/**
 * I420 part 1 §2: a tab just reopened for `sessionId` joins the Kiro
 * process that keeps the chat's woken turn ([[I420 closed-chat woken turn –
 * spec]]). Both reopen paths run it right after creating the tab, before
 * its panel mounts. Returns whether it attached.
 */
export function runReopenJoin(
	sessionId: string,
	payloadHasHelperLoad: boolean,
	ports: {
		findSessionHolder: (id: string) => { tabId: string } | null;
		findSessionKeeper: (id: string) => SessionKeeper | null;
		attach: (keeper: SessionKeeper) => void;
	},
): boolean {
	const decision = decideReopenJoin({
		mode: "restore",
		holderTabId: ports.findSessionHolder(sessionId)?.tabId ?? null,
		keeper: ports.findSessionKeeper(sessionId),
		payloadHasHelperLoad,
	});
	if (decision.kind !== "join") return false;
	ports.attach(decision.keeper);
	return true;
}

/**
 * b3 §2 "Opening a helper that isn't live": the restore payload for a
 * record. A stale helper record mounts with an empty transcript and its
 * messages held as the fallback (`helperLoad`), so the tab acquires at once
 * and renders the engine's replay; any other record restores on screen.
 */
export function planRestorePayload(input: {
	sessionId: string;
	messages: ChatMessage[];
	contextNotes: ContextNote[];
	record: Pick<SavedSessionInfo, "helperOf" | "helperStale" | "helperSynced">;
}): {
	sessionId: string;
	messages: ChatMessage[];
	contextNotes: ContextNote[];
	helperLoad?: { held: ChatMessage[] };
} {
	const decision = decideNotLiveHelperOpen({
		helperOf: input.record.helperOf,
		stale: isHelperRecordStale(input.record),
	});
	if (decision.kind === "load-from-engine") {
		return {
			sessionId: input.sessionId,
			messages: [],
			contextNotes: input.contextNotes,
			helperLoad: { held: input.messages },
		};
	}
	return {
		sessionId: input.sessionId,
		messages: input.messages,
		contextNotes: input.contextNotes,
	};
}

/**
 * I420 part 1 §2: the step both reopen paths run for their new tabs, in
 * order: plan each restore payload once (outside any state updater), seed
 * it, join the process that keeps the chat, then persist the tab's IDs,
 * with that same plan's helper load deciding the join (D4).
 */
export function seedReopenedTabs(
	tabs: ReadonlyArray<{
		tabId: string;
		sessionId: string;
		recordId: string | null | undefined;
		messages: ChatMessage[];
		contextNotes: ContextNote[];
		record: Pick<SavedSessionInfo, "helperOf" | "helperStale" | "helperSynced">;
	}>,
	ports: {
		setPayload(tabId: string, plan: ReturnType<typeof planRestorePayload>): void;
		persistIds(tabId: string, sessionId: string, recordId: string | null): void;
		join(tabId: string, sessionId: string, payloadHasHelperLoad: boolean): void;
	},
): void {
	const plans = tabs.map((t) =>
		planRestorePayload({
			sessionId: t.sessionId,
			messages: t.messages,
			contextNotes: t.contextNotes,
			record: t.record,
		}),
	);
	tabs.forEach((t, i) => ports.setPayload(t.tabId, plans[i]));
	// The join comes before the IDs are persisted, so the holder check it
	// makes can never count the new tab as already holding the chat.
	tabs.forEach((t, i) => ports.join(t.tabId, t.sessionId, "helperLoad" in plans[i]));
	tabs.forEach((t) => ports.persistIds(t.tabId, t.sessionId, t.recordId ?? null));
}

/**
 * Build the quick-prompt match context from the workspace's active note, for
 * the zero-tab landing's quick-prompt chips. No active note → empty context
 * (only `always show` prompts surface). Read once at render — the landing is
 * transient, so it does not subscribe to live metadata changes.
 */
function buildLandingNoteContext(plugin: AgentClientPlugin): NoteMatchContext {
	const file = plugin.app.workspace.getActiveFile();
	if (!file) return { tags: [], frontmatter: null };
	const cache = plugin.app.metadataCache.getFileCache(file);
	return {
		tags: cache ? (getAllTags(cache) ?? []) : [],
		frontmatter: cache?.frontmatter ?? null,
	};
}

// ============================================================================
// ChatComponent — React root with tab management
// ============================================================================

function ChatComponent({
	plugin,
	view,
	viewId,
}: {
	plugin: AgentClientPlugin;
	view: ChatView;
	viewId: string;
}) {
	const initialAgentId = resolveInitialAgentId({
		restoreEnabled: plugin.settings.restoreTabsOnStartup,
		viewStateAgentId: view.getInitialAgentId(),
		defaultAgentId: plugin.settings.defaultAgentId,
	});

	// Chat Timestamps: keep the plugin's day store current for this view's
	// window (focus and visibility re-checks), following popout moves.
	useDayStoreRegistration(view.containerEl);

	// ============================================================
	// Tab Persistence — synchronous restore for initial render
	// ============================================================
	// Read persisted leaf state synchronously from plugin.settings
	// (already in memory from loadData). This lets useTabManager
	// initialize with restored tabs on the first render — no async
	// two-phase mount needed.
	//
	// Resolution (once, on mount — the lazy initializer guarantees the adopt
	// pop runs exactly once):
	//   - Restart path: Obsidian recreates this leaf with its original id, so
	//     the synchronous id-match wins and the recently-closed stack is left
	//     intact. (Restart auto-restores.)
	//   - Default open (ribbon / "Open chat"): a fresh leaf with no id-match
	//     and no force-fresh intent → adopts the most-recently-closed tab set,
	//     so opening the panel resumes where you left off.
	//   - Explicit "new view" ("Open new view" menu/command, or "New chat" with
	//     no panel): sets the one-shot force-fresh intent, consumed here →
	//     stays a single fresh tab. "New" is the only path that doesn't
	//     restore. Gated on the "Restore tabs on startup" setting.
	//     See [[ACP Restore Tabs on View Reopen]].
	//   - Toggle restore (I400): a leaf the plugin opened after a Settings
	//     disable → enable takes the entry registered for exactly its id,
	//     before the stack, so pairing never depends on render order.
	const [restoredLeaf] = useState<PerLeafTabState | null>(() =>
		resolveMountRestore({
			idMatch: readPersistedLeafState(plugin, viewId),
			takePending: () => plugin.takePendingRestore(viewId),
			consumeForceFresh: () => plugin.consumeForceFreshView(),
			restoreEnabled: plugin.settings.restoreTabsOnStartup,
			adoptClosed: () => plugin.adoptClosedLeaf(),
		}),
	);
	// When the resolved source was adopted (its leafId differs from this fresh
	// leaf's viewId), hand it to useTabPersistence as the restore source so
	// message history loads by the snapshot's tab sessionIds — a disk read by
	// the new viewId would find nothing. undefined on the restart path leaves
	// that path byte-for-byte unchanged.
	const restoreSource = useMemo(
		() =>
			restoredLeaf && restoredLeaf.leafId !== viewId
				? restoredLeaf
				: undefined,
		[restoredLeaf, viewId],
	);
	const restoredTabs = useMemo(
		() =>
			restoredLeaf ? persistedToRuntime(restoredLeaf.tabs) : undefined,
		[restoredLeaf],
	);

	// Per-tab restored drafts, keyed by tabId, read synchronously from the
	// persisted leaf state. Seeds each ChatPanel's composer at first mount so a
	// half-typed prompt survives panel close/reopen and restart. Synchronous
	// (not the async useTabPersistence restore) because initial input state
	// must be seeded at mount — unlike message history, applied post-mount.
	// See [[ACP Preserve Unsent Draft Text Per Tab]].
	const restoredDraftByTabId = useMemo(() => {
		const map: Record<string, string> = {};
		for (const t of restoredLeaf?.tabs ?? []) {
			if (typeof t.draftText === "string" && t.draftText !== "") {
				map[t.tabId] = t.draftText;
			}
		}
		return map;
	}, [restoredLeaf]);

	// Per-tab restored working directory, keyed by tabId. Passed as the
	// workingDirectory prop so restored tabs keep their cwd (suppresses
	// the launch notice and shows the banner).
	const restoredCwdByTabId = useMemo(() => {
		const map: Record<string, string> = {};
		for (const t of restoredLeaf?.tabs ?? []) {
			if (
				typeof t.workingDirectory === "string" &&
				t.workingDirectory !== ""
			) {
				map[t.tabId] = t.workingDirectory;
			}
		}
		return map;
	}, [restoredLeaf]);

	// A new tab's seeded folder: a helper tab works in its parent's folder
	// ([[Agent-Spawned Sessions]] §2, written by the on-demand open), and b3
	// D6's New chat in directory from a helper tab opens a tab in the picked
	// folder. Read after the restored map; a new tab's ID is never in it.
	const [seededCwdByTabId, setSeededCwdByTabId] = useState<
		Record<string, string>
	>({});

	// Per-tab restored session mode, keyed by tabId (I231). Validated at the
	// deserialize edge: only a non-empty string is passed on; anything else
	// means "no mode recorded" and the agent's saved default applies.
	const restoredModeByTabId = useMemo(() => {
		const map: Record<string, string> = {};
		for (const t of restoredLeaf?.tabs ?? []) {
			if (typeof t.modeId === "string" && t.modeId !== "") {
				map[t.tabId] = t.modeId;
			}
		}
		return map;
	}, [restoredLeaf]);

	// Per-tab restored unread mark, keyed by tabId (I406). Read through the
	// one validator at the deserialize edge: absent is no mark, anything that
	// isn't a saved kind is logged and dropped. Never fails the tab set.
	const restoredUnseenByTabId = useMemo(
		() =>
			buildRestoredUnseenByTabId(restoredLeaf?.tabs ?? [], (bad) =>
				getLogger().warn("[ChatView] Dropped invalid unseen mark on tab:", bad),
			),
		[restoredLeaf],
	);

	// Per-tab restored Kiro engine, keyed by tabId (D2). Read through the one
	// validator at the deserialize edge: an invalid value is dropped and
	// logged; absent means unknown and the restore loads as before.
	const restoredEngineByTabId = useMemo(() => {
		const map: Record<string, "v2" | "v3"> = {};
		for (const t of restoredLeaf?.tabs ?? []) {
			const engine = parseSessionEngine(t.kiroEngine, (raw) =>
				getLogger().warn("[ChatView] Dropped invalid Kiro engine on tab:", raw),
			);
			if (engine) map[t.tabId] = engine;
		}
		return map;
	}, [restoredLeaf]);

	const tabManager = useTabManager(
		initialAgentId,
		restoredTabs,
		restoredLeaf?.activeTabId,
		// Default tab names use the agent's display name ("Claude Code 08:14
		// AM"). Read at call time, so a renamed agent's new name is used.
		(agentId) => getCurrentAgent(plugin.settings, agentId).displayName,
	);
	const { tabs, activeTabId, activeTab } = tabManager;

	// ============================================================
	// Recently-closed-tab stack (F13 — Undo Close Tab)
	// ============================================================
	// Per-leaf, in-memory LIFO stack of closed tabs. reopenClosed() pops the
	// head, loads its transcript + context from disk, and recreates a tab that
	// reuses the existing restore-by-sessionId path (see reopenPayload below).
	const recentlyClosed = useRecentlyClosedTabs();

	// Restore payload for tabs recreated by reopenClosed(), keyed by the new
	// tabId. Feeds the same ChatPanel restore props the mount-time persistence
	// path uses (restoredSessionId / restoredMessages / restoredContextNotes),
	// so a reopened tab rehydrates its conversation identically to a tab
	// restored on startup. The render prefers this over the mount-time maps.
	const [reopenPayload, setReopenPayload] = useState<
		Record<
			string,
			{
				sessionId: string;
				messages: ChatMessage[];
				contextNotes: ContextNote[];
				/** Agent's title for a restore with no local record (I223). */
				agentTitle?: string;
				/** b3 §2: load a not-live helper from the engine, record held. */
				helperLoad?: { held: ChatMessage[] };
			}
		>
	>({});

	// One-shot seed for tabs spawned by a `newTab` quick prompt, keyed by the
	// new tabId. The new tab's ChatPanel consumes it on mount (send through the
	// lazy-acquisition path, or just seed the composer). Mirrors reopenPayload.
	const [pendingPromptByTab, setPendingPromptByTab] = useState<
		Record<
			string,
			{
				text: string;
				send: boolean;
				contextNotes?: ContextNote[];
				modeId?: string;
				/** Opened by a link that chose agent/mode → origin banner. */
				linkOrigin?: boolean;
				/** URI fire: no provisional active-note pill in this tab. */
				suppressAutoContext?: boolean;
			}
		>
	>({});

	// Track C — fork payload, keyed by new tabId. Seeds the ORIGINAL session's
	// transcript for display in a tab opened via Session History "fork"; the
	// tab branches a NEW session on first send (connect-then-fork via
	// restoredForkSessionId). Kept separate from reopenPayload so a fork tab is
	// NOT given the original sessionId as restoredSessionId (which would load
	// the original instead of branching).
	const [forkPayload, setForkPayload] = useState<
		Record<
			string,
			{
				sessionId: string;
				messages: ChatMessage[];
				contextNotes: ContextNote[];
				/** Explicit, collision-suffixed "Fork: …" title for the branch. */
				title: string;
			}
		>
	>({});

	// ============================================================
	// Per-tab AcpClient management
	// ============================================================
	const acpClientsRef = useRef<Map<string, AcpClient>>(new Map());

	// Per-tab session ID tracking (for rename persistence to session history)
	const tabSessionIdsRef = useRef<Map<string, string | null>>(new Map());

	// Session-ID signature — changes when any tab acquires or loses a session.
	// Drives useTabPersistence save effect (I57). A ref-only approach misses
	// the render cycle needed to propagate the change to the hook's effect deps.
	const [sessionSignature, setSessionSignature] = useState("");

	// Draft signature — bumped (debounced) when any tab's composer text
	// changes, so useTabPersistence saves the draft shortly after typing.
	// (Draft persistence — restart fix.)
	const [draftSignature, setDraftSignature] = useState("");

	// Per-tab persisted session IDs (for lazy session restore on first keystroke)
	const persistedSessionIdsRef = useRef<Map<string, string | null>>(
		new Map(restoredLeaf?.tabs.map((t) => [t.tabId, t.sessionId]) ?? []),
	);

	// Per-tab history record ids as each tab reports them (I269). Absent until
	// a tab's first report; null after a reset.
	const tabRecordIdsRef = useRef<Map<string, string | null>>(new Map());

	// Per-tab history record ids from the restore sources (I269): the startup
	// tab state, a reopened closed tab, a history Restore. The tab's own
	// handle wins once registered; this covers a save before it is.
	const persistedRecordIdsRef = useRef<Map<string, string>>(
		new Map(
			(restoredLeaf?.tabs ?? [])
				.filter((t) => typeof t.recordId === "string" && t.recordId !== "")
				.map((t) => [t.tabId, t.recordId as string]),
		),
	);

	// ============================================================
	// Corruption detection (T16/T17)
	// ============================================================
	useEffect(() => {
		if (!hasCorruptedLeafState(plugin, viewId)) return;
		const notice = new Notice(
			t("notices.tabRestoreCorrupted"),
			0, // persistent until dismissed
		);
		// Add "View details" link to the notice
		const fragment = notice.messageEl.createEl("a", {
			text: ` ${t("notices.viewDetails")}`,
			cls: "agent-client-corruption-link",
		});
		fragment.addEventListener("click", (e) => {
			e.preventDefault();
			notice.hide();
			const rawState = JSON.stringify(
				plugin.settings.perLeafTabStates,
				null,
				2,
			);
			const modal = new CorruptionRecoveryModal(
				plugin.app,
				rawState,
				() => {
					// Retry: reload the plugin (simplest way to re-attempt restore)
					const appAny = plugin.app as unknown as {
						plugins: {
							disablePlugin: (id: string) => Promise<void>;
							enablePlugin: (id: string) => Promise<void>;
						};
					};
					void appAny.plugins
						.disablePlugin(plugin.manifest.id)
						.then(() =>
							appAny.plugins.enablePlugin(plugin.manifest.id),
						);
				},
				async () => {
					// Discard: clear tab state via settings service
					await plugin.settingsService.discardTabState();
					notice.hide();
				},
			);
			modal.open();
		});
	}, [plugin, viewId]);

	// [[Agent-Spawned Sessions]] §1 Telling the view: one `onHelperEvent`
	// subscription per tab client this view creates. The handler is read
	// through a ref because it closes over the latest tabs.
	const helperEventRef = useRef<
		(tabId: string, client: AcpClient, event: HelperEvent) => void
	>(() => {});
	const helperUnsubsRef = useRef(new Map<string, () => void>());
	const unownedWorkingRef = useRef<
		(tabId: string, client: AcpClient, event: UnownedWorkingEvent) => void
	>(() => {});
	// b3 §1 (T34): each client's helper rows, for the engine titles of
	// tab-less helpers. Read through a ref, like the link handler.
	const helperRowsRef = useRef<(client: AcpClient) => void>(() => {});
	const helperRowsUnsubsRef = useRef(new Map<string, () => void>());

	const getOrCreateClient = useCallback(
		(tabId: string, opts?: { trackMcpAuth?: boolean }): AcpClient => {
			let client = acpClientsRef.current.get(tabId);
			if (!client) {
				const created = plugin.getOrCreateAcpClient(tabId, opts);
				client = created;
				acpClientsRef.current.set(tabId, created);
				helperUnsubsRef.current.get(tabId)?.();
				const offLink = created.onHelperEvent((event) =>
					helperEventRef.current(tabId, created, event),
				);
				// b3 §8: a session outside the owned set started a turn.
				const offUnowned = created.onUnownedWorking((event) =>
					unownedWorkingRef.current(tabId, created, event),
				);
				helperUnsubsRef.current.set(tabId, () => {
					offLink();
					offUnowned();
				});
				helperRowsUnsubsRef.current.get(tabId)?.();
				helperRowsUnsubsRef.current.set(
					tabId,
					created.onHelperRowsChange(() => helperRowsRef.current(created)),
				);
			}
			return client;
		},
		[plugin],
	);

	/**
	 * I420 part 1 §2: a tab just reopened for `sessionId` joins the Kiro
	 * process that keeps the chat's woken turn, before its panel mounts (as
	 * `openHelperTab` attaches), so it shows the turn and starts no process
	 * of its own. A stale helper record (`helperLoad`) never joins (D4).
	 */
	const joinKeeperOnReopen = useCallback(
		(newTabId: string, sessionId: string, payloadHasHelperLoad: boolean) => {
			runReopenJoin(sessionId, payloadHasHelperLoad, {
				findSessionHolder: (id) => plugin.viewRegistry.findSessionHolder(id),
				findSessionKeeper: (id) => plugin.viewRegistry.findSessionKeeper(id),
				attach: (keeper) => {
					void getOrCreateClient(newTabId)
						.attach(keeper.client, sessionId, {
							tabId: newTabId,
							parentGeneration: keeper.generation,
						})
						.catch((err: unknown) =>
							getLogger().warn("[ChatView] Reopen join failed:", err),
						);
				},
			});
		},
		[plugin, getOrCreateClient],
	);

	const removeClient = useCallback(
		async (tabId: string, unsentDiscard?: UnsentDiscardDecision) => {
			// I388: drop the view's ref first, so the view-unmount sweep can't
			// call removeAcpClient a second time mid-discard and this view
			// never hands out the retiring client.
			acpClientsRef.current.delete(tabId);
			helperUnsubsRef.current.get(tabId)?.();
			helperUnsubsRef.current.delete(tabId);
			helperRowsUnsubsRef.current.get(tabId)?.();
			helperRowsUnsubsRef.current.delete(tabId);
			await plugin.removeAcpClient(tabId, unsentDiscard);
			tabSessionIdsRef.current.delete(tabId);
			tabRecordIdsRef.current.delete(tabId);
		},
		[plugin],
	);

	// Cleanup all clients on unmount
	useEffect(() => {
		return () => {
			for (const unsub of helperUnsubsRef.current.values()) unsub();
			helperUnsubsRef.current.clear();
			for (const tabId of acpClientsRef.current.keys()) {
				void plugin.removeAcpClient(tabId);
			}
			acpClientsRef.current.clear();
		};
	}, [plugin]);

	// Shared VaultService (one per view, not per tab)
	const vaultService = useMemo(() => view.vaultService, [view.vaultService]);

	// ============================================================
	// Tab Persistence — save side + async message loading
	// ============================================================
	const persistenceStorage: TabPersistenceStorage = useMemo(
		() => ({
			saveTabStateForLeaf: (leafId: string, state: PerLeafTabState) =>
				plugin.settingsService.saveTabStateForLeaf(leafId, state),
			loadTabStateForLeaf: (leafId: string) =>
				plugin.settingsService.loadTabStateForLeaf(leafId),
			loadSessionMessages: (sessionId: string, recordId?: string | null) =>
				plugin.settingsService.loadSessionMessages(sessionId, recordId),
			loadSessionContextNotes: (
				sessionId: string,
				recordId?: string | null,
			) =>
				plugin.settingsService.loadSessionContextNotes(
					sessionId,
					recordId,
				),
		}),
		[plugin.settingsService],
	);

	// I432: one binding for the tab state, reopen-closed, the tab list,
	// rename and the holder lookup.
	const getSessionIdForTab = useCallback(
		(tabId: string) =>
			tabBoundSessionId(
				tabId,
				tabSessionIdsRef.current,
				persistedSessionIdsRef.current,
			),
		[],
	);

	const getScrollPositionForTab = useCallback(
		(_tabId: string) => 0, // TODO: wire real scroll position in a follow-up commit
		[],
	);

	// Per-tab callback handles, registered by each ChatPanel. Declared here —
	// ahead of useTabPersistence — so getDraftForTab can read live composer
	// text from them at save-time. Also consumed by the IChatViewContainer
	// delegation and the F11 broadcast wiring further down.
	const activeCallbacksRef = useRef<ChatPanelCallbacks | null>(null);
	const tabHandlesRef = useRef<Map<string, ChatPanelCallbacks>>(new Map());

	// Resolves a tab's current unsent draft for persistence. Reads the live
	// composer value via the already-registered per-tab callbacks
	// (getInputState().text) — no extra plumbing. Read at save-time via the
	// hook's ref, so this closure does not itself trigger extra saves.
	const getDraftForTab = useCallback(
		(tabId: string) =>
			tabHandlesRef.current.get(tabId)?.getInputState()?.text ?? "",
		[],
	);

	// Resolves a tab's current resolved working directory for persistence.
	const getWorkingDirectoryForTab = useCallback(
		(tabId: string) =>
			tabHandlesRef.current.get(tabId)?.getWorkingDirectory() ?? "",
		[],
	);

	// Resolves a tab's history record id for persistence (I269). The tab's
	// own report wins once made — including "none" after a reset — so the
	// id it was restored with can't follow a new chat.
	const getRecordIdForTab = useCallback(
		(tabId: string) =>
			resolveRecordIdForSave(
				{
					has: tabRecordIdsRef.current.has(tabId),
					id: tabRecordIdsRef.current.get(tabId) ?? null,
				},
				persistedRecordIdsRef.current.get(tabId) ?? null,
			),
		[],
	);

	// Resolves a tab's session engine for persistence (D2).
	const getKiroEngineForTab = useCallback(
		(tabId: string) => tabHandlesRef.current.get(tabId)?.getKiroEngine() ?? "",
		[],
	);

	// Resolves a tab's current session mode for persistence (I231).
	const getModeIdForTab = useCallback(
		(tabId: string) => tabHandlesRef.current.get(tabId)?.getModeId() ?? "",
		[],
	);

	// Debounced draft-save trigger. Each ChatPanel calls this on composer
	// change; after the debounce we recompute a signature from all tabs' live
	// drafts and bump state, which fires useTabPersistence's save effect. Using
	// window.setTimeout (popout-window compat); timer ref typed as number.
	const draftDebounceRef = useRef<number | null>(null);
	const bumpDraftSignature = useCallback(() => {
		if (draftDebounceRef.current !== null) {
			window.clearTimeout(draftDebounceRef.current);
		}
		draftDebounceRef.current = window.setTimeout(() => {
			draftDebounceRef.current = null;
			const sig = Array.from(tabHandlesRef.current.entries())
				.map(
					([id, cb]) =>
						`${id}:${cb.getModeId()}:${cb.getInputState()?.text ?? ""}`,
				)
				.join("||");
			setDraftSignature(sig);
		}, DRAFT_SAVE_DEBOUNCE_MS);
	}, []);
	useEffect(() => {
		return () => {
			if (draftDebounceRef.current !== null) {
				window.clearTimeout(draftDebounceRef.current);
			}
		};
	}, []);

	// I406: the leaf's live unread marks and their debounced save trigger.
	const unseenPersistence = useUnseenPersistence({
		restoredUnseenByTabId,
		tabIds: tabs.map((t) => t.tabId),
	});

	const tabPersistence = useTabPersistence({
		leafId: viewId,
		tabs,
		activeTabId,
		getSessionId: getSessionIdForTab,
		getScrollPosition: getScrollPositionForTab,
		getDraft: getDraftForTab,
		getWorkingDirectory: getWorkingDirectoryForTab,
		getModeId: getModeIdForTab,
		getKiroEngine: getKiroEngineForTab,
		getRecordId: getRecordIdForTab,
		getUnseen: unseenPersistence.getUnseen,
		storage: persistenceStorage,
		restoreEnabled: plugin.settings.restoreTabsOnStartup,
		sessionSignature,
		draftSignature,
		unseenSignature: unseenPersistence.signature,
		restoreSource,
	});

	// Expose flushSave to the view class for onClose
	const flushSaveRef = useRef(tabPersistence.flushSave);
	flushSaveRef.current = tabPersistence.flushSave;
	useEffect(() => {
		view.setFlushSave(() => flushSaveRef.current());
	}, [view]);

	// I193: expose an awaited session-message flush across all tabs to the
	// view class for onClose. Each tab's ChatPanel registers a
	// flushSessionSave callback (tabHandlesRef); onClose awaits them so the
	// final turn is durable on quit/reload, mirroring the tab-state flush.
	useEffect(() => {
		view.setFlushSessionSaves(async () => {
			const handles = Array.from(tabHandlesRef.current.values());
			await Promise.all(
				handles.map((h) => h.flushSessionSave?.().catch(() => {})),
			);
		});
	}, [view]);

	// Agent identity is owned by the tab (TabInfo.agentId, persisted) and by
	// per-tab restore. The legacy onAgentIdRestored->addTab effect was removed:
	// it appended a spurious last-agent tab on every reload (clobbering the
	// per-tab restore and ignoring the Default Agent setting when restore is
	// off). view.setAgentId is now a downstream mirror only.
	// See [[Tab Agent Identity and Session Acquisition Unification]] D1 + TP-I05.

	// ============================================================
	// Tab callbacks
	// ============================================================
	const handleAddTab = useCallback(() => {
		tabManager.addTab(plugin.settings.defaultAgentId);
	}, [tabManager, plugin.settings.defaultAgentId]);

	// newTab quick prompt: spawn a fresh tab on the default agent and seed it
	// with the resolved prompt. addTab appends and (when foreground) activates;
	// the new tab's ChatPanel reads `initialPrompt` on mount and either sends
	// (queues until the lazy session connects) or only seeds its composer. A
	// background open (foreground:false) appends without switching — the tab
	// still mounts and sends, the user stays on their current tab.
	const handleOpenInNewTab = useCallback(
		(
			text: string,
			opts: {
				send: boolean;
				foreground: boolean;
				/** Context notes to carry into the spawned tab (landing carry). */
				contextNotes?: ContextNote[];
				/** Agent for the new tab (quick prompt `agent:`); else default. */
				agentId?: string;
				/** Mode for the new tab's first session (quick prompt `mode:`). */
				modeId?: string;
				linkOrigin?: boolean;
				suppressAutoContext?: boolean;
			},
		) => {
			const newTabId = tabManager.addTab(
				opts.agentId ?? plugin.settings.defaultAgentId,
				undefined,
				opts.foreground,
			);
			setPendingPromptByTab((prev) => ({
				...prev,
				[newTabId]: {
					text,
					send: opts.send,
					contextNotes: opts.contextNotes,
					modeId: opts.modeId,
					linkOrigin: opts.linkOrigin,
					suppressAutoContext: opts.suppressAutoContext,
				},
			}));
		},
		[tabManager, plugin.settings.defaultAgentId],
	);

	// `obsidian://agent-console` fires reach the view here, not through the
	// active tab's callbacks, so they work with zero tabs open too
	// ([[Agent Console Quick Prompt URIs]]).
	useEffect(() => {
		view.setOpenPromptInNewTab((text, opts) => handleOpenInNewTab(text, opts));
		return () => view.setOpenPromptInNewTab(null);
	}, [view, handleOpenInNewTab]);

	// I259: a tab's own decision on whether closing it deletes its
	// never-sent agent session. No handle means keep.
	const snapshotUnsentDiscard = useCallback(
		(tabId: string): UnsentDiscardDecision =>
			tabHandlesRef.current.get(tabId)?.snapshotUnsentDiscard?.() ?? {
				kind: "keep",
				reason: "no-session",
			},
		[],
	);

	// I489: the one capture for the close, the bulk close and the bulk
	// confirm's reopenable count. b3 §5: a helper tab still attached to its
	// parent's process isn't captured; its tray row and "Open helper" reopen
	// it. A §8 join is attached but not a helper, so it is captured (I484).
	const closingPorts = useMemo(
		() =>
			closingPortsFor({
				snapshotUnsentDiscard,
				getSessionId: getSessionIdForTab,
				getRecordId: getRecordIdForTab,
				clientsRef: acpClientsRef,
			}),
		[snapshotUnsentDiscard, getSessionIdForTab, getRecordIdForTab],
	);

	// [[Agent-Spawned Sessions]] §7 One close gate: working helpers over the
	// process-owning tabs being closed, never attached tabs.
	const countHelpersFor = useCallback(
		(ids: readonly string[]): number =>
			countClosingHelpers(ids, (id) => acpClientsRef.current.get(id)),
		[],
	);

	const closeTabNow = useCallback(
		(tabId: string) => {
			// Closing the last tab is allowed — it lands on the zero-tab
			// landing screen (Decision 1). No single-tab guard here.
			// Live list: a confirm may have been open (§7).
			const current = tabsRef.current;
			const idx = current.findIndex((t) => t.tabId === tabId);
			if (idx === -1) return;
			const tab = current[idx];
			// I259: decide before the tab (and its handle) goes away.
			const { unsentDiscard, record } = closedRecordFor(
				{ tab, position: idx },
				closingPorts,
			);
			recentlyClosed.capture(record);
			void removeClient(tabId, unsentDiscard);
			tabManager.removeTab(tabId);
		},
		[removeClient, tabManager, recentlyClosed, closingPorts],
	);

	/**
	 * Every single-tab close (the tab's ✕ and menu, the close command, the
	 * tab list's row ✕ and Shift+Delete) asks first when the tab's process
	 * has working helpers (§7); Cancel leaves the tab in place.
	 */
	const handleCloseTab = useCallback(
		(tabId: string) => {
			const helpers = countHelpersFor([tabId]);
			if (helpers > 0) {
				view.confirmHelperClose(helpers, "tab", () => closeTabNow(tabId));
				return;
			}
			closeTabNow(tabId);
		},
		[view, countHelpersFor, closeTabNow],
	);

	/**
	 * Close exactly `ids` (a bulk close's targets, frozen at click time):
	 * each tab still open is captured, its client retired, and all captured
	 * records pushed as one reopen group. Reads the live tab list, so a tab
	 * that opened while the confirm modal was up is not touched.
	 * See [[Confirm Bulk Tab Close and Group Reopen]] §1.
	 */
	const closeTabsById = useCallback(
		(ids: readonly string[], keptTabId: string) => {
			const { closing, anchor } = deriveBulkClosePlan(
				tabsRef.current,
				ids,
				keptTabId,
			);
			if (closing.length === 0) return;
			const records: ClosedTabRecord[] = [];
			for (const { tab, position, afterTabId } of closing) {
				// I259: decide before the tab (and its handle) goes away.
				const { unsentDiscard, record } = closedRecordFor(
					{ tab, position, afterTabId },
					closingPorts,
				);
				if (record) records.push(record);
				void removeClient(tab.tabId, unsentDiscard);
			}
			recentlyClosed.captureGroup(records, anchor);
			tabManager.removeTabs(
				closing.map((c) => c.tab.tabId),
				keptTabId,
			);
		},
		[removeClient, tabManager, recentlyClosed, closingPorts],
	);

	/**
	 * Close others / Close to the right (Close below): freeze the targets,
	 * then confirm when 2+ would close and the setting is on.
	 */
	const handleBulkClose = useCallback(
		(
			tabId: string,
			kind: BulkCloseKind,
			orientation: "horizontal" | "vertical",
		) => {
			const current = tabsRef.current;
			const targets = deriveBulkCloseTargets(current, tabId, kind);
			if (targets.length === 0) return;
			// I489: counted with the capture the close runs.
			const captured = targets.filter((id) => {
				const tab = current.find((t) => t.tabId === id);
				return (
					tab !== undefined &&
					closedRecordFor({ tab, position: 0 }, closingPorts).record !== null
				);
			}).length;
			const label = current.find((t) => t.tabId === tabId)?.label ?? "";
			requestBulkClose({
				count: targets.length,
				enabled: plugin.settings.confirmCloseWithMultipleTabs,
				// §7: the helper line joins the bulk confirm, or asks alone.
				workingHelpers: countHelpersFor(targets),
				run: () => closeTabsById(targets, tabId),
				confirm: (run, workingHelpers) =>
					view.confirmBulkClose(
						{
							count: targets.length,
							label,
							kind,
							orientation,
							reopenable: reopenableCount(captured),
							workingHelpers,
						},
						run,
					),
				confirmHelpers: (run, workingHelpers) =>
					view.confirmHelperClose(
						workingHelpers,
						targets.length > 1 ? "chats" : "tab",
						run,
					),
			});
		},
		[
			plugin,
			view,
			countHelpersFor,
			closeTabsById,
			closingPorts,
		],
	);

	const handleCloseOtherTabs = useCallback(
		(tabId: string, orientation?: "horizontal" | "vertical") =>
			handleBulkClose(tabId, "others", orientation ?? "horizontal"),
		[handleBulkClose],
	);

	const handleCloseTabsToRight = useCallback(
		(tabId: string, orientation?: "horizontal" | "vertical") =>
			handleBulkClose(tabId, "right", orientation ?? "horizontal"),
		[handleBulkClose],
	);

	// Reopen the most-recently-closed group and restore its conversations
	// (F13; groups per [[Confirm Bulk Tab Close and Group Reopen]] §2). The
	// flow lives in services/group-reopen.ts; deps are read through a ref so
	// the reopener (and its single-flight flag) is created once per leaf.
	type ReopenLoaded = {
		messages: Awaited<ReturnType<typeof persistenceStorage.loadSessionMessages>>;
		contextNotes: Awaited<
			ReturnType<typeof persistenceStorage.loadSessionContextNotes>
		>;
	};
	const makeReopenDeps = (): GroupReopenDeps<ReopenLoaded> => ({
		pop: () => recentlyClosed.reopenLast(),
		pushBack: (group) =>
			recentlyClosed.captureGroup(group, group[0]?.position ?? 0),
		isHeld: (sessionId) =>
			plugin.viewRegistry.findSessionHolder(sessionId) !== null,
		// b3 §5: a helper that is live again opens through §2, never in a
		// second process.
		openLive: (sessionId) =>
			runLiveHelperOpen(sessionId, {
				findHelperParent: (sid) => plugin.viewRegistry.findHelperParent(sid),
				findSessionHolder: (sid) => plugin.viewRegistry.findSessionHolder(sid),
			}) !== null,
		reveal: (sessionId) =>
			plugin.viewRegistry.findSessionHolder(sessionId)?.reveal(),
		load: async (record) => {
			const [messages, contextNotes] = await Promise.all([
				persistenceStorage.loadSessionMessages(
					record.sessionId,
					record.recordId,
				),
				persistenceStorage.loadSessionContextNotes(
					record.sessionId,
					record.recordId,
				),
			]);
			return { messages, contextNotes };
		},
		isAlive: () => view.hasTabManager(),
		insert: (records, loaded) => {
			// One update inserts the group and sets the active tab.
			const newIds = tabManager.insertRestoredTabs(
				records.map((r) => ({
					agentId: r.agentId,
					label: r.label,
					labelIsCustom: r.labelIsCustom,
					labelIsDefault: r.labelIsDefault,
					position: r.position,
					afterTabId: r.afterTabId,
				})),
			);
			// Seed each new tab's restore payload so its ChatPanel rehydrates
			// (idle-seed on arrival, I43/I61; reconnect on first keystroke).
			// b3 §2: a stale helper record loads from the engine. I420 part 1
			// §2: each tab joins the process that keeps its chat, and then its
			// IDs are persisted synchronously so the insert-driven save effect
			// captures them (getSessionIdForTab reads this ref until the tab reports).
			const saved = plugin.settingsService.getSavedSessions();
			seedReopenedTabs(
				newIds.map((id, i) => ({
					tabId: id,
					sessionId: records[i].sessionId,
					recordId: records[i].recordId,
					messages: loaded[i].messages ?? [],
					contextNotes: loaded[i].contextNotes ?? [],
					record:
						findSessionRecord(saved, { by: "sessionId", id: records[i].sessionId }) ??
						{},
				})),
				{
					setPayload: (tabId, plan) =>
						setReopenPayload((prev) => ({ ...prev, [tabId]: plan })),
					persistIds: (tabId, sessionId, recordId) => {
						persistedSessionIdsRef.current.set(tabId, sessionId);
						if (recordId) persistedRecordIdsRef.current.set(tabId, recordId);
					},
					join: joinKeeperOnReopen,
				},
			);
		},
		notifyEmpty: () => {
			new Notice(t("notices.noRecentlyClosedSession"));
		},
	});
	const reopenDepsRef = useRef(makeReopenDeps);
	reopenDepsRef.current = makeReopenDeps;
	const reopenClosed = useMemo(
		() => createGroupReopener<ReopenLoaded>(() => reopenDepsRef.current()),
		[],
	);

	/**
	 * Apply a user-requested tab rename (manual or F15 AI) to the tab and to
	 * session history. Persists through the single writer (Phase 4 §2c) so the
	 * rename can't be clobbered by a concurrent turn-end save. Resolves the
	 * session id through getSessionIdForTab (I73, I432): a restored tab
	 * reports its restored id at mount, the persisted id stands in only
	 * before that report, and a tab that moved on renames no old record.
	 * createIfMissing:false keeps the prior
	 * skip-if-missing contract (a tab whose session isn't in history is a
	 * no-op).
	 */
	const applyTabRename = useCallback(
		async (tabId: string, agentId: string, title: string) => {
			tabManager.setTabLabel(tabId, title, true);
			const renameSessionId = getSessionIdForTab(tabId);
			if (renameSessionId) {
				await plugin.settingsService.sessionStore.renameSession({
					// I269: the tab's own record when it has one.
					recordId: getRecordIdForTab(tabId) || null,
					sessionId: renameSessionId,
					agentId,
					cwd: "",
					title,
					createIfMissing: false,
				});
			}
		},
		[plugin, tabManager, getRecordIdForTab, getSessionIdForTab],
	);

	const handleRenameTab = useCallback(
		(tabId: string) => {
			const tab = tabs.find((t) => t.tabId === tabId);
			if (!tab) return;

			const modal = new EditTitleModal(
				plugin.app,
				tab.label,
				(newTitle) => {
					commitTabRename({
						tabId,
						newTitle,
						tabs,
						truncate: truncateLabel,
						notifyDuplicate: () =>
							new Notice(t("notices.duplicateTabName")),
						// Label + single-writer persist, shared with Rename
						// with AI.
						apply: (title) =>
							applyTabRename(tabId, tab.agentId, title),
						// The modal hands focus back to the tab it was opened
						// from; the user's next step is to type (TS-I09).
						refocus: () => scheduleComposerRefocus(view.containerEl),
					});
				},
				// Cancelling the rename leaves the flow the same way saving
				// does: back in the composer, not on the tab (TS-I09).
				() =>
					applyComposerFocus("rename-tab", {
						focusUnconditional: () =>
							scheduleComposerRefocus(view.containerEl),
						focusGuarded: () =>
							scheduleComposerRefocus(view.containerEl),
					}),
			);
			modal.open();
		},
		[tabs, plugin, applyTabRename, view],
	);

	// ============================================================
	// F15 — Rename with AI
	// ============================================================
	const [aiRenamingTabIds, setAiRenamingTabIds] = useState<
		ReadonlySet<string>
	>(() => new Set());
	const aiRenamingRef = useRef<Set<string>>(new Set());
	const tabsRef = useRef(tabs);
	tabsRef.current = tabs;

	const handleAiRenameTab = useCallback(
		async (tabId: string) => {
			if (aiRenamingRef.current.has(tabId)) return;
			const tab = tabsRef.current.find((x) => x.tabId === tabId);
			const handle = tabHandlesRef.current.get(tabId);
			if (!tab || !handle) return;

			const labelAtStart = tab.label;
			aiRenamingRef.current.add(tabId);
			setAiRenamingTabIds(new Set(aiRenamingRef.current));
			try {
				const result = await handle.requestAiTitle();
				// I387: one decision for apply / notice / silence (tab closed
				// while its agent was starting, or a reset replaced the wake).
				const outcome = decideAiRenameNotice(
					result.kind,
					tabsRef.current.some((x) => x.tabId === tabId),
				);
				if (outcome.kind === "silent") return;
				if (outcome.kind === "notice") {
					if (result.kind === "failed") {
						getLogger().warn("[F15] AI rename failed:", result.error);
					}
					new Notice(t(outcome.key));
					return;
				}
				const now = tabsRef.current;
				const decision = decideAiTitleApply({
					labelAtStart,
					currentLabel:
						now.find((x) => x.tabId === tabId)?.label ?? null,
					title: result.kind === "title" ? result.title : null,
					otherLabels: now
						.filter((x) => x.tabId !== tabId)
						.map((x) => x.label),
				});
				if (decision.kind === "apply") {
					await applyTabRename(tabId, tab.agentId, decision.label);
				} else if (decision.reason === "no-title") {
					new Notice(t("notices.aiRenameFailed"));
				}
			} finally {
				aiRenamingRef.current.delete(tabId);
				setAiRenamingTabIds(new Set(aiRenamingRef.current));
			}
		},
		[applyTabRename],
	);

	const handleAddTabWithAgent = useCallback(
		(e: React.MouseEvent) => {
			e.preventDefault();
			const menu = new Menu();
			registerOpenMenu(menu);
			const agents = plugin.getAvailableAgents();
			for (const agent of agents) {
				menu.addItem((item: MenuItem) => {
					item.setTitle(agent.displayName).onClick(() => {
						tabManager.addTab(agent.id);
					});
				});
			}
			showMenuAtEvent(menu, e);
		},
		[plugin, tabManager],
	);

	// ============================================================
	// State change callback for tab icons
	// ============================================================
	const handleTabStateChange = useCallback(
		(tabId: string, state: TabState) => {
			tabManager.setTabState(tabId, state);
		},
		[tabManager],
	);

	const handleTabLabelChange = useCallback(
		(tabId: string, label: string) => {
			if (label === "") {
				tabManager.resetTab(tabId);
				return;
			}
			// F03: auto-applied labels (prompt-derived interim + the AI title
			// swap) get a filesystem-style numeric suffix on collision with
			// another OPEN tab's label, computed here at apply time against the
			// other tabs only. Never retroactively renumbered when a sibling
			// closes. Manual renames go through handleRenameTab (custom=true)
			// and reject duplicates instead (T40/I22).
			const truncated = truncateLabel(label);
			const otherLabels = tabManager.tabs
				.filter((t) => t.tabId !== tabId)
				.map((t) => t.label);
			tabManager.setTabLabel(
				tabId,
				suffixOnCollision(truncated, otherLabels),
			);
		},
		[tabManager],
	);

	const handleSessionIdChange = useCallback(
		(tabId: string, sessionId: string | null) => {
			tabSessionIdsRef.current.set(tabId, sessionId);
			// Trigger a save via useTabPersistence by updating the session
			// signature (I57 — ensures sessionId is persisted on acquisition).
			setSessionSignature(
				buildTabIdentitySignature(
					tabSessionIdsRef.current,
					tabRecordIdsRef.current,
				),
			);
		},
		[],
	);

	// I433: a reset started a new chat in the tab (New chat, agent switch,
	// same-agent pick, hard reload), so the tab stops holding its old
	// session: the §1 lookup, a restart and a rename no longer use it.
	const handleSessionReset = useCallback(
		(tabId: string) => {
			clearTabSessionEntries(
				tabSessionIdsRef.current,
				persistedSessionIdsRef.current,
				tabId,
			);
			setSessionSignature(
				buildTabIdentitySignature(
					tabSessionIdsRef.current,
					tabRecordIdsRef.current,
				),
			);
			// A hold kept only by the client, or by the persisted map of a tab
			// that hasn't reported yet, doesn't change the signature string, so
			// notify directly.
			plugin.viewRegistry.notifyHoldersChanged();
		},
		[plugin],
	);

	// I433: rows re-read whether a tab holds their sender when this view's
	// tabs or sessions change, never on tab icon state.
	useHolderSignal(
		plugin.viewRegistry,
		tabManager.tabs.map((t) => t.tabId),
		sessionSignature,
	);

	// [[Agent-Spawned Sessions]] §2 The helper branch: the tab left its
	// helper, so it loses the mark and banner and no map still names it.
	const handleHelperDeparted = useCallback(
		(tabId: string, helperId: string) => {
			tabManager.setSpawnedBy(tabId, null);
			clearHelperSessionEntries(
				[tabSessionIdsRef.current, persistedSessionIdsRef.current],
				tabId,
				helperId,
			);
			setSessionSignature(
				buildTabIdentitySignature(
					tabSessionIdsRef.current,
					tabRecordIdsRef.current,
				),
			);
		},
		[tabManager],
	);

	// I269: a record id minted, adopted or dropped saves the tab state too.
	const handleRecordIdChange = useCallback(
		(tabId: string, recordId: string | null) => {
			applyRecordIdReport(
				tabRecordIdsRef.current,
				persistedRecordIdsRef.current,
				tabId,
				recordId,
			);
			setSessionSignature(
				buildTabIdentitySignature(
					tabSessionIdsRef.current,
					tabRecordIdsRef.current,
				),
			);
		},
		[],
	);

	// ============================================================
	// [[Agent-Spawned Sessions]] §1 holder lookup and §2 opening
	// ============================================================

	/**
	 * The tab of this view that holds `sessionId`: open, restored, released
	 * or detached. Reads the live and persisted session maps and the tab's
	 * client, which keeps its session ID across a detach.
	 */
	const findHolderTabId = useCallback(
		(sessionId: string): string | null =>
			findSessionHolderTab(
				sessionId,
				tabsRef.current.map((t) => t.tabId),
				tabSessionIdsRef.current,
				persistedSessionIdsRef.current,
				(id) => acpClientsRef.current.get(id)?.getSessionId() ?? null,
			),
		[],
	);

	// I433: the holder source below reads the tab manager through a ref, so
	// its effect runs only on mount and unmount instead of on every tab icon
	// change (each one makes a new `tabManager`).
	const tabManagerRef = useRef(tabManager);
	tabManagerRef.current = tabManager;

	const sessionHolderFor = useCallback(
		(tabId: string): SessionHolder | null => {
			const tab = tabsRef.current.find((t) => t.tabId === tabId);
			if (!tab) return null;
			return {
				viewId: view.viewId,
				tabId,
				label: tab.label,
				reveal: () => {
					tabManagerRef.current.setActiveTab(tabId);
					view.revealOwningLeaf();
				},
				attachHelper: (parent, helperId, spawnedBy, opts = {}) => {
					const client = getOrCreateClient(tabId);
					// [[Claude Code sub-agent tabs]] §2: the holder path writes
					// the sub-agent's record too.
					if (parent.getHelperTraits(helperId)?.revivable === false) {
						void plugin.settingsService.sessionStore
							.recordSubagentOpen({
								sessionId: helperId,
								parentSessionId: parent.getSessionId() ?? "",
								agentId: tab.agentId,
								cwd: getWorkingDirectoryForTab(tabId) ?? "",
								title: tab.label,
							})
							.catch((err: unknown) =>
								getLogger().warn("[ChatView] Sub-agent record write failed:", err),
							);
					}
					void client
						.attach(parent, helperId, {
							tabId,
							parentGeneration: opts.parentGeneration,
							...(opts.mode ? { mode: opts.mode } : {}),
						})
						.then(() => {
							// §2 Marking: only once the client reports the attach,
							// so an attach that stopped at the §1 recheck leaves no mark.
							if (
								!client.isAttached() ||
								client.getAttachedHelperId() !== helperId
							) {
								return;
							}
							const current = tabsRef.current.find((t) => t.tabId === tabId);
							if (!spawnedBy || !current || current.spawnedBy) return;
							tabManagerRef.current.setSpawnedBy(tabId, spawnedBy);
							if (opts.renamedTitle) {
								tabManagerRef.current.setTabLabel(tabId, opts.renamedTitle, true);
							}
						})
						.catch((err: unknown) =>
							getLogger().warn("[ChatView] Attach in place failed:", err),
						);
				},
				isAttachedHelper: (helperId) => {
					const client = acpClientsRef.current.get(tabId);
					return (
						client?.isAttached() === true &&
						client.getAttachedHelperId() === helperId
					);
				},
				retryHelperLoad: () =>
					tabHandlesRef.current.get(tabId)?.retryHelperLoad?.(),
				reviewHelperRequest: (helperId) =>
					tabHandlesRef.current.get(tabId)?.reviewHelperRequest?.(helperId),
			};
		},
		[view, getOrCreateClient],
	);

	useEffect(() => {
		view.setSessionHolderSource((sessionId) => {
			const tabId = findHolderTabId(sessionId);
			return tabId ? sessionHolderFor(tabId) : null;
		});
		view.setTabHolderSource((tabId) => sessionHolderFor(tabId));
		return () => {
			view.setSessionHolderSource(null);
			view.setTabHolderSource(null);
		};
	}, [view, findHolderTabId, sessionHolderFor]);

	/**
	 * A helper tab's parent (§2 Marking): open in this view (read from its
	 * tabs, reactive), else in another view through the registry when the
	 * banner renders.
	 */
	const helperParentFor = (tab: TabInfo): { label: string; open: boolean } | null => {
		if (!tab.spawnedBy) return null;
		const parentId = tab.spawnedBy.tabId;
		const here = tabManager.tabs.find((t) => t.tabId === parentId);
		const open = here
			? { label: here.label }
			: (plugin.viewRegistry.findTab(parentId) ?? null);
		return deriveHelperParent(tab.spawnedBy, open);
	};
	const helperParentLabel = (tab: TabInfo): string =>
		helperParentFor(tab)?.label ?? tab.spawnedBy?.label ?? "";
	const revealHelperParent = (tab: TabInfo): void => {
		const parentId = tab.spawnedBy?.tabId;
		if (!parentId) return;
		const holder =
			sessionHolderFor(parentId) ?? plugin.viewRegistry.findTab(parentId);
		if (holder) holder.reveal();
		else new Notice(t("notices.chatNotOpenInTab"));
	};

	/**
	 * b3 §12: the helper banner's Review. Switch to the parent tab, then run
	 * the tray's Review there for the helper this tab holds; the parent's
	 * list jumps once it renders as the active tab.
	 */
	const reviewInHelperParent = (tab: TabInfo): void => {
		const parentId = tab.spawnedBy?.tabId;
		if (!parentId) return;
		const holder =
			sessionHolderFor(parentId) ?? plugin.viewRegistry.findTab(parentId);
		if (!holder) {
			new Notice(t("notices.chatNotOpenInTab"));
			return;
		}
		holder.reveal();
		const helperId = acpClientsRef.current.get(tab.tabId)?.getAttachedHelperId();
		if (helperId) holder.reviewHelperRequest?.(helperId);
	};

	/**
	 * A `linked` event from a tab client of this view: attach the tab that
	 * already holds the helper, in any view; otherwise open no tab and write
	 * the helper's history record (b3 §1).
	 */
	const handleHelperLinked = useCallback(
		(emitterTabId: string, parentClient: AcpClient, event: HelperEvent) =>
			runHelperLinked(emitterTabId, parentClient, event, {
				findHolderTabId,
				tabs: () => tabsRef.current,
				savedSessions: () => plugin.settingsService.getSavedSessions(),
				findSessionHolder: (id) => plugin.viewRegistry.findSessionHolder(id),
				sessionStore: plugin.settingsService.sessionStore,
				cwdFor: getWorkingDirectoryForTab,
			}),
		[plugin, findHolderTabId, getWorkingDirectoryForTab],
	);
	// b3 §8: attach the tab that holds the session, in any view, through the
	// §1 holder path, unmarked (no `spawnedBy`). Synchronous: the handler
	// writes the working row only when no attach started in this call.
	unownedWorkingRef.current = (emitterTabId, client, event) => {
		try {
			const holder = plugin.viewRegistry.findSessionHolder(event.sessionId);
			if (!holder || holder.tabId === emitterTabId) return;
			holder.attachHelper(client, event.sessionId, null, {
				parentGeneration: client.getProcessGeneration(),
			});
		} catch (err: unknown) {
			getLogger().warn("[ChatView] §8 attach failed:", err);
		}
	};
	helperEventRef.current = (tabId, client, event) => {
		// Synchronous: an attach in place must tell the parent's handler it
		// is coming before the link call returns (b3 §1).
		try {
			handleHelperLinked(tabId, client, event);
		} catch (err: unknown) {
			getLogger().warn("[ChatView] Helper link failed:", err);
		}
	};

	/**
	 * b3 §2 steps 2–4, in the view that holds the parent tab: add the
	 * helper's tab after the parent and its helper tabs, active, with an
	 * empty transcript and the helper ID kept, reveal this view, and attach
	 * the tab's client for a load before its panel mounts.
	 */
	// b3 D6: in a helper tab, the menu's agent picks and New chat in
	// directory open a new, empty tab (placed and activated as addTab places
	// any new tab); the helper tab is untouched. A picked folder seeds the
	// new tab's folder in the same handler, so its first render reads it.
	const openNewChatFromHelperTab = useCallback(
		(request: { agentId: string; cwd?: string }) => {
			const newTabId = tabManager.addTab(request.agentId);
			const cwd = request.cwd;
			if (cwd) setSeededCwdByTabId((prev) => ({ ...prev, [newTabId]: cwd }));
		},
		[tabManager],
	);

	const openHelperTab = useCallback(
		(parentTabId: string, parentClient: AcpClient, helperId: string) => {
			const parentTab = tabsRef.current.find((t) => t.tabId === parentTabId);
			if (!parentTab) return;
			const parentGeneration = parentClient.getProcessGeneration();
			const record = findSessionRecord(
				plugin.settingsService.getSavedSessions(),
				{ by: "sessionId", id: helperId },
			);
			const plan = planHelperTabOpen({
				parentTab,
				parentSessionId: parentClient.getSessionId() ?? "",
				helperSessionId: helperId,
				record: record ?? null,
				engineTitle: parentClient.getSessionTitle(helperId),
			});
			const newTabId = tabManager.addTab(
				parentTab.agentId,
				plan.label,
				true,
				"fresh",
				false,
				{ insertAfter: plan.insertAfter, spawnedBy: plan.spawnedBy },
			);
			// The user's rename sticks as a custom label (§2 Label).
			if (plan.labelIsCustom) tabManager.setTabLabel(newTabId, plan.label, true);
			// [[Claude Code sub-agent tabs]] §2 The record at open: a helper the
			// agent can't load by ID gets its `subagentOf` record now, so the
			// tab is read-only before its first save.
			if (parentClient.getHelperTraits(helperId)?.revivable === false) {
				void plugin.settingsService.sessionStore
					.recordSubagentOpen({
						sessionId: helperId,
						parentSessionId: parentClient.getSessionId() ?? "",
						agentId: parentTab.agentId,
						cwd: getWorkingDirectoryForTab(parentTabId) ?? "",
						title: plan.label,
					})
					.then((recordId) => {
						if (recordId && !persistedRecordIdsRef.current.has(newTabId)) {
							persistedRecordIdsRef.current.set(newTabId, recordId);
						}
					})
					.catch((err: unknown) =>
						getLogger().warn("[ChatView] Sub-agent record write failed:", err),
					);
			}
			// Attach before the panel mounts, so it never spawns its own process.
			const client = getOrCreateClient(newTabId, { trackMcpAuth: false });
			void client
				.attach(parentClient, helperId, {
					tabId: newTabId,
					parentGeneration,
					mode: "load",
				})
				.catch((err: unknown) =>
					getLogger().warn("[ChatView] Helper attach failed:", err),
				);
			const cwd = getWorkingDirectoryForTab(parentTabId);
			if (cwd) setSeededCwdByTabId((prev) => ({ ...prev, [newTabId]: cwd }));
			persistedSessionIdsRef.current.set(newTabId, helperId);
			if (record?.recordId) {
				persistedRecordIdsRef.current.set(newTabId, record.recordId);
			}
			// Step 3: an empty transcript; the load's replay fills it.
			setReopenPayload((prev) => ({
				...prev,
				[newTabId]: { sessionId: helperId, messages: [], contextNotes: [] },
			}));
			view.revealOwningLeaf();
		},
		[plugin, tabManager, getOrCreateClient, getWorkingDirectoryForTab, view],
	);

	useEffect(() => {
		view.setHelperParentSource((sessionId) => {
			for (const tab of tabsRef.current) {
				const client = acpClientsRef.current.get(tab.tabId);
				if (!client?.isLiveHelper(sessionId)) continue;
				return {
					viewId: view.viewId,
					tabId: tab.tabId,
					label: tab.label,
					sessionId: client.getSessionId() ?? "",
					generation: client.getProcessGeneration(),
					client,
					openHelper: (helperId) => openHelperTab(tab.tabId, client, helperId),
				};
			}
			return null;
		});
		return () => view.setHelperParentSource(null);
	}, [view, openHelperTab]);

	// I420 part 1 §1: this view's tabs whose own process keeps a closed chat.
	useEffect(() => {
		view.setSessionKeeperSource((sessionId) => {
			const out: Array<{ keeper: SessionKeeper; kept: KeptFacts }> = [];
			for (const tab of tabsRef.current) {
				const client = acpClientsRef.current.get(tab.tabId);
				const kept = client?.keepsSession(sessionId) ?? null;
				if (!client || !kept) continue;
				out.push({
					keeper: {
						viewId: view.viewId,
						tabId: tab.tabId,
						label: tab.label,
						sessionId: client.getSessionId() ?? "",
						generation: client.getProcessGeneration(),
						client,
					},
					kept,
				});
			}
			return out;
		});
		return () => view.setSessionKeeperSource(null);
	}, [view]);

	// b3 §1 (T34): a later engine title for a tab-less helper reaches its
	// record from the view that owns the parent tab, keeping a rename and
	// the record's place in Session History.
	const helperTitlesSeenRef = useRef(
		new WeakMap<AcpClient, Map<string, string | null>>(),
	);
	helperRowsRef.current = (client) => {
		const { seen, writes } = collectHelperTitleWrites(
			helperTitlesSeenRef.current.get(client) ?? new Map(),
			client.getHelperRows(),
		);
		helperTitlesSeenRef.current.set(client, seen);
		for (const write of writes) {
			const record = findSessionRecord(
				plugin.settingsService.getSavedSessions(),
				{ by: "sessionId", id: write.sessionId },
			);
			if (!record) continue;
			void plugin.settingsService.sessionStore
				.applySuggestedTitle({
					sessionId: write.sessionId,
					recordId: record.recordId,
					agentId: record.agentId,
					cwd: record.cwd ?? "",
					suggestedTitle: write.title,
					keepCustom: true,
					keepRecency: true,
				})
				.catch((err: unknown) =>
					getLogger().warn("[ChatView] Helper title failed:", err),
				);
		}
	};

	/** Find a tab that owns the given session ID (for I20: avoid restoring an already-open session) */
	const findTabBySessionId = useCallback(
		(sessionId: string): { tabId: string; label: string } | null => {
			for (const [tabId, sid] of tabSessionIdsRef.current) {
				if (sid === sessionId) {
					const tab = tabs.find((t) => t.tabId === tabId);
					if (tab) return { tabId: tab.tabId, label: tab.label };
				}
			}
			return null;
		},
		[tabs],
	);

	// Track C — open a history session in a tab (restore or fork). The
	// session-history modal routes its restore/fork actions here (via the
	// onOpenSessionInTab prop threaded through ChatPanel) instead of restoring
	// INTO the current tab, so the active session is never clobbered ("safe
	// defaults — no surprise data loss", [[Restore-fork gated on agent
	// connection]]). Gated on data + intent, not connection — Restore stays
	// lazy for reading; Fork eagerly branches as an explicit action.
	//
	// Target-tab decision:
	//   - target already open in another tab → switch to it (I20)
	//   - otherwise → append a NEW tab, activated, seeded so its ChatPanel
	//     rehydrates via the same restored* props the F13 reopen + startup
	//     restore paths use. (Reuse-of-an-empty-lazy-tab is a deferred
	//     refinement — restored* props are read at mount, so a fresh tab is
	//     the mechanism that actually works; always-new-tab is also the safe
	//     default that never clobbers.)
	//
	// Restore loads the original session; fork branches a NEW session from it.
	//
	// Chat ID ([[Agent Console Chat ID]]): a chat link opens a record through
	// `openRecordInTab` with the record's id, so the new tab binds the clicked
	// id, restores that record's current agent session and loads its
	// transcript. The history modal passes no record id and keeps today's
	// lookup by session id. Returns what it did, so the link handler can tell
	// an open from a switch from a record that went away.
	const openRecordInTab = useCallback(
		async (
			sessionId: string,
			mode: "restore" | "fork",
			opts: { recordId?: ChatId | null; agentTitle?: string } = {},
		): Promise<OpenRecordResult> => {
			// Restore whichever agent the session ran on (plugin-level history),
			// falling back to the active tab's agent when unknown.
			const savedSessions = plugin.settingsService.getSavedSessions();
			const plan = planHistoryOpen({
				sessionId,
				recordId: opts.recordId,
				savedSessions,
			});
			// b3 §2: a live helper opens (or switches to) its one tab, in its
			// parent's view, attached to the parent's process.
			if (mode === "restore") {
				const live = runLiveHelperOpen(
					plan.kind === "gone" ? sessionId : plan.sessionId,
					{
						findHelperParent: (id) => plugin.viewRegistry.findHelperParent(id),
						findSessionHolder: (id) => plugin.viewRegistry.findSessionHolder(id),
					},
				);
				if (live) return live;
			}
			if (plan.kind === "gone") return "gone";
			const { saved } = plan;

			// Switch-if-open is RESTORE-only (I20): restoring a session that is
			// already open just focuses its tab. Fork must NOT switch — forking
			// a session whose tab is open is the primary use case, so it always
			// branches into a new tab.
			if (mode === "restore") {
				const existing = findTabBySessionId(plan.sessionId);
				if (existing) {
					tabManager.setActiveTab(existing.tabId);
					return "switched";
				}
			}

			const agentId =
				saved?.agentId ??
				activeTab?.agentId ??
				plugin.settings.defaultAgentId;
			// Forks can't earn an AI title (the rubric fires only on a tab's
			// first message and a fork is seeded with the transcript), so they
			// won't diverge on their own — the resolver suffixes the "Fork: …"
			// title against existing saved-session titles so forks stay distinct.
			const label = deriveRestoreTabLabel({
				mode,
				savedTitle: saved?.title,
				agentTitle: opts.agentTitle,
				savedTitles: savedSessions.map((s) => s.title ?? ""),
				// Same text the history row shows for an untitled session, so a
				// restored tab reads like the row that was clicked (I227).
				fallback: defaultSessionTitle(),
				forkLabel: (base) => t("chat.tabs.forkPrefix", { label: base }),
			});

			// Load the transcript + context notes from disk — the same storage
			// the reopen/startup-restore paths read. A chat link loads by the
			// record id; the history modal by the session id, as before.
			const [messages, contextNotes] = await Promise.all([
				persistenceStorage.loadSessionMessages(
					plan.sessionId,
					plan.loadRecordId,
				),
				persistenceStorage.loadSessionContextNotes(
					plan.sessionId,
					plan.loadRecordId,
				),
			]);

			const newTabId = tabManager.addTab(
				agentId,
				label,
				true,
				mode === "restore" ? "restored" : "fresh",
			);
			// RC-1: mark the seeded label custom so ChatPanel's auto-derivation
			// (first-message-derived label / AI-title swap) doesn't clobber it.
			// The restored saved title (already the AI title) and the "Fork: …"
			// prefix must stick. setTabLabel ignores non-custom overwrites of a
			// custom label (useTabManager L194), so this is the protection.
			tabManager.setTabLabel(newTabId, label, true);

			if (mode === "fork") {
				// Seed the original transcript for display; the new tab branches
				// a NEW session (forkExistingSession: a server fork, or a local
				// branch seeded with the transcript) right after it opens, or on
				// first send if that fails. No persisted ids: the branch gets
				// its own record id when it is created, never its parent's
				// (Chat ID D5).
				setForkPayload((prev) => ({
					...prev,
					[newTabId]: {
						sessionId: plan.sessionId,
						messages: messages ?? [],
						contextNotes: contextNotes ?? [],
						title: label,
					},
				}));
			} else {
				// Seed transcript + the session id so the tab loads it lazily on
				// first send (and survives a later restart). b3 §2: a stale helper
				// record loads from the engine. I420 part 1 §2: then join the
				// process that keeps the chat.
				seedReopenedTabs(
					[
						{
							tabId: newTabId,
							sessionId: plan.sessionId,
							recordId: plan.persistedRecordId,
							messages: messages ?? [],
							contextNotes: contextNotes ?? [],
							record: saved ?? {},
						},
					],
					{
						setPayload: (tabId, restorePlan) =>
							setReopenPayload((prev) => ({
								...prev,
								[tabId]: {
									...restorePlan,
									// I223: only a session with no local record needs the
									// agent's title; a local record already has its own.
									agentTitle: saved ? undefined : opts.agentTitle,
								},
							})),
						persistIds: (tabId, sessionId, recordId) => {
							persistedSessionIdsRef.current.set(tabId, sessionId);
							if (recordId) persistedRecordIdsRef.current.set(tabId, recordId);
						},
						join: joinKeeperOnReopen,
					},
				);
			}
			return "opened";
		},
		[
			findTabBySessionId,
			tabManager,
			plugin.settingsService,
			plugin.viewRegistry,
			activeTab?.agentId,
			plugin.settings.defaultAgentId,
			persistenceStorage,
			joinKeeperOnReopen,
		],
	);

	// The history modal's restore and fork actions. Same signature and
	// promise as before, so a rejected open still reaches the modal's
	// restore-failed and fork-failed notices; the open result is dropped.
	const openSessionInTab = useCallback(
		async (
			sessionId: string,
			cwd: string,
			mode: "restore" | "fork",
			agentTitle?: string,
		): Promise<void> => {
			void cwd; // cwd is carried for parity; agentCwd is resolved per tab.
			await openRecordInTab(sessionId, mode, { agentTitle });
		},
		[openRecordInTab],
	);

	// Chat links ([[Agent Console Chat ID]]): the bridge this panel hands the
	// link handler. Built once; it reads the current tabs and maps on every
	// call. Registered on mount, cleared on unmount.
	const openChatBridge = useOpenChatBridge({
		tabs,
		tabRecordIdsRef,
		persistedRecordIdsRef,
		persistedSessionIdsRef,
		getRecordIdForTab,
		setActiveTab: tabManager.setActiveTab,
		getSavedSessions: () => plugin.settingsService.getSavedSessions(),
		openRecordInTab,
	});
	useEffect(() => {
		view.setOpenChat(openChatBridge);
		return () => view.setOpenChat(null);
	}, [view, openChatBridge]);

	// Copy link to chat, from a tab's right-click menu (Chat ID D11, D16).
	// Everything is read at click time: the binding, the records, the label,
	// and the panel's current window for the clipboard.
	const handleCopyChatLink = useCallback(
		(tabId: string) => {
			const tab = tabsRef.current.find((x) => x.tabId === tabId);
			void runChatLinkCopy(
				{
					recordId: getRecordIdForTab(tabId),
					records: plugin.settingsService.getSavedSessions(),
					title: tab?.label ?? "",
					vaultName: plugin.app.vault.getName(),
				},
				{
					writeText: (text) =>
						view.containerEl.win.navigator.clipboard.writeText(text),
					notify: (message) => new Notice(message),
					logError: (message, error) => getLogger().error(message, error),
					refocus: () => scheduleComposerRefocus(view.containerEl),
				},
			);
		},
		[plugin, view, getRecordIdForTab],
	);

	// Session history opened from the zero-tab landing (no ChatPanel host).
	// Local source only; restore/fork route through openSessionInTab above,
	// which spawns a matched-or-new tab (works at zero tabs).
	const landingHistory = useLandingHistoryModal(plugin, openSessionInTab);

	// ── First-run facts (design C § 2, § 7) ──
	// One subscription to the plugin's facts store: the zero-tab landing's
	// card and agent picker, and the What's new hold. Probes start only at
	// zero tabs (a tab's gate starts its own); the store seeds synchronously.
	const firstRunStore = plugin.getFirstRunStore();
	const landingAgentId = plugin.settings.defaultAgentId;
	const firstRunSnapshot = useFirstRunFacts(firstRunStore, {
		targetAgentId: landingAgentId,
		getSettings: () => plugin.settings,
		enabled: tabs.length === 0,
	});
	// The landing card (no session, so no Try anyway). Chat with opens a tab
	// on that agent; the store makes it the default.
	const landingFirstRun = useFirstRunCard({
		store: firstRunStore,
		getSettings: () => plugin.settings,
		snapshot: firstRunSnapshot,
		surface: {
			targetAgentId: landingAgentId,
			surface: "landing",
			messageCount: 0,
			sessionReachedReady: false,
		},
		actions: {
			chat: (agentId) => {
				tabManager.addTab(agentId);
			},
			openSettings: () => {
				const s = plugin.app as unknown as {
					setting: { open(): void; openTabById(id: string): void };
				};
				s.setting.open();
				s.setting.openTabById(plugin.manifest.id);
			},
			openUrl: (url) => {
				window.open(url, "_blank");
			},
			copyText: (text) => navigator.clipboard.writeText(text),
		},
	});

	// Landing "New chat with an agent" — resolver-gated (detected agents only,
	// default-marked, shown only on a real choice). The decision lives in
	// deriveAgentPickerOptions; this only renders its options as a menu.
	const handleLandingAddTabWithAgent = useCallback(
		(e: React.MouseEvent) => {
			e.preventDefault();
			const picker = deriveAgentPickerOptions({
				available: plugin.getAvailableAgents(),
				detected: plugin.firstRunFacts().facts?.ready ?? null,
				defaultAgentId: plugin.settings.defaultAgentId,
			});
			const menu = new Menu();
			registerOpenMenu(menu);
			for (const opt of picker.options) {
				menu.addItem((item: MenuItem) => {
					item.setTitle(
						opt.isDefault
							? t("chat.tabs.defaultAgentSuffix", {
									name: opt.displayName,
								})
							: opt.displayName,
					).onClick(() => {
						tabManager.addTab(opt.id);
					});
				});
			}
			showMenuAtEvent(menu, e);
		},
		[plugin, tabManager],
	);

	// ============================================================
	// Register callbacks for IChatViewContainer (active tab only)
	// (activeCallbacksRef / tabHandlesRef are declared earlier so
	// getDraftForTab can read live composer text at save-time.)
	// ============================================================
	useEffect(() => {
		view.setCallbacks({
			getDisplayName: () =>
				activeCallbacksRef.current?.getDisplayName() ??
				t("chat.tabs.chatFallback"),
			getInputState: () =>
				activeCallbacksRef.current?.getInputState() ?? null,
			setInputState: (state) =>
				activeCallbacksRef.current?.setInputState(state),
			canSend: () => activeCallbacksRef.current?.canSend() ?? false,
			sendMessage: async () =>
				(await activeCallbacksRef.current?.sendMessage()) ?? false,
			cancelOperation: async () =>
				activeCallbacksRef.current?.cancelOperation(),
			hasPendingQueue: () =>
				activeCallbacksRef.current?.hasPendingQueue() ?? false,
			runQuickPrompt: (prompt, opts) =>
				activeCallbacksRef.current?.runQuickPrompt(prompt, opts),
			startQuickPromptSearch: () =>
				activeCallbacksRef.current?.startQuickPromptSearch(),
			saveComposerAsQuickPrompt: () =>
				activeCallbacksRef.current?.saveComposerAsQuickPrompt(),
			getWorkingDirectory: () =>
				activeCallbacksRef.current?.getWorkingDirectory() ?? "",
			getModeId: () => activeCallbacksRef.current?.getModeId() ?? "",
			getKiroEngine: () => activeCallbacksRef.current?.getKiroEngine() ?? "",
			openHistory: () => activeCallbacksRef.current?.openHistory(),
			flushSessionSave: async () =>
				activeCallbacksRef.current?.flushSessionSave(),
			requestAiTitle: async () =>
				(await activeCallbacksRef.current?.requestAiTitle()) ?? {
					kind: "failed",
					error: new Error("No chat panel registered for the active tab"),
				},
			getAiRenameAffordance: (inFlight) =>
				activeCallbacksRef.current?.getAiRenameAffordance(inFlight) ?? {
					kind: "enabled",
				},
		});
		view.setTabHandlesAccessor(() =>
			Array.from(tabHandlesRef.current.entries()).map(([tabId, cb]) => ({
				tabId,
				getInputState: cb.getInputState,
				setInputState: cb.setInputState,
				canSend: cb.canSend,
				sendMessage: cb.sendMessage,
				cancelOperation: cb.cancelOperation,
				hasPendingQueue: cb.hasPendingQueue,
			})),
		);
	}, [view]);

	// ============================================================
	// Persist agent ID when active tab changes
	// ============================================================
	useEffect(() => {
		// No active tab (zero-tab landing) → nothing to mirror.
		if (activeTab) view.setAgentId(activeTab.agentId);
	}, [view, activeTab?.agentId]);

	// Expose tabManager to the view class for commands
	useEffect(() => {
		view.setTabManager(tabManager);
	}, [view, tabManager]);

	// Expose F13 reopen + a capture-aware active-tab close to the view class.
	// The close-session-tab COMMAND must route through handleCloseTab (which
	// captures the closed record + removes the client) rather than calling
	// tabManager.removeTab directly, so undo-close works after a command close.
	useEffect(() => {
		view.setReopenClosedTab(() => {
			void reopenClosed();
		});
		view.setCloseActiveTab(() => {
			handleCloseTab(activeTabId);
		});
		view.setCountWorkingHelpers(() =>
			countHelpersFor(tabsRef.current.map((t) => t.tabId)),
		);
		view.setAiRenameActiveTab(() => {
			void handleAiRenameTab(activeTabId);
		});
	}, [view, reopenClosed, handleCloseTab, handleAiRenameTab, activeTabId, countHelpersFor]);

	// I202 review: tell the view which chats this panel holds (open tabs and
	// reopenable closed tabs), so eviction and cleanup never touch them even
	// when Restore tabs on startup doesn't save tab state.
	useEffect(() => {
		view.setLiveSessionIdsSource(() => {
			const ids: string[] = [];
			for (const sid of tabSessionIdsRef.current.values()) {
				if (sid) ids.push(sid);
			}
			// I269: a tab also holds its record by record id.
			for (const rid of tabRecordIdsRef.current.values()) {
				if (rid) ids.push(rid);
			}
			return ids.concat(
				recentlyClosed.sessionIds(),
				recentlyClosed.recordIds(),
			);
		});
	}, [view, recentlyClosed]);

	// The chevron's element, registered by whichever tab surface is mounted,
	// so the show-tab-list command can anchor the panel under it.
	const handleRegisterTabListAnchor = useCallback(
		(getAnchor: () => HTMLElement | null) => view.setTabListAnchor(getAnchor),
		[view],
	);

	// Prune broadcast handles for tabs that have closed (F11)
	useEffect(() => {
		const liveIds = new Set(tabs.map((t) => t.tabId));
		for (const id of tabHandlesRef.current.keys()) {
			if (!liveIds.has(id)) {
				tabHandlesRef.current.delete(id);
			}
		}
	}, [tabs]);

	// Vertical tab rail: subscribe to the display setting only (a primitive),
	// so per-turn session saves and rail width commits don't re-render this
	// component and its unmemoized panels. Above the zero-tab early return.
	const tabDisplay = useTabDisplay(plugin.settingsService);
	// "What's new" card (I300): one stable element for this view, shown above
	// the panels or on the landing. Must stay above the early return below –
	// beside the TabsLayout JSX it would change the hook count.
	// A keyboard dismiss returns focus to this view's composer – or, on the
	// no-agent landing, its first control – instead of leaving it on <body>
	// when the card unmounts. Scoped to contentEl (where React mounts), so
	// Obsidian's own view-header buttons are never picked.
	const refocusViewAfterWhatsNew = useCallback(
		() => scheduleViewRefocus(view.contentEl),
		[view],
	);
	// I535: `view` is the Show tab list host – the instance itself, stable for
	// the view's life, so the memoized card element doesn't change per render.
	const whatsNewNotice = useWhatsNewNotice(
		plugin,
		refocusViewAfterWhatsNew,
		view,
		tabs.length > 0,
	);

	// What's new hold (design C § 7): held while the agent the user would
	// talk to (the active tab's, or the default at zero tabs) is a built-in
	// the facts didn't find, until a tab's session reaches ready for it.
	const whatsNewHold = useWhatsNewHold({
		snapshot: firstRunSnapshot,
		settings: plugin.settings,
		defaultAgentId: landingAgentId,
		tabs,
		activeTabId,
	});
	const shownWhatsNew = whatsNewHold.held ? null : whatsNewNotice;

	// Searchable tab list ([[Agent Console Type to Filter Tab List]]). Above
	// the zero-tab early return so the hook count never changes. Close and
	// choose go through the latest handlers (useTabListPanel); saved records
	// are read once per open.
	const tabListPanel = useTabListPanel({
		app: plugin.app,
		tabs,
		activeTabId,
		closeTab: handleCloseTab,
		chooseTab: (tabId) => {
			if (!view.isAttached()) return;
			tabManager.setActiveTab(tabId);
			view.focus();
		},
		createSnapshotSource: () => {
			const agents = plugin.getAvailableAgents();
			const adapter = plugin.app.vault.adapter;
			const vaultRoot =
				adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";
			return createTabSnapshotSource({
				getSavedSessions: () => plugin.settingsService.getSavedSessions(),
				getRecordId: getRecordIdForTab,
				getSessionId: getSessionIdForTab,
				getCwd: getWorkingDirectoryForTab,
				agentName: (agentId) =>
					agents.find((a) => a.id === agentId)?.displayName ?? agentId,
				defaultCwdFor: (agentId) =>
					vaultRoot
						? resolveCwdForAgent(plugin.settings, agentId, vaultRoot).dir
						: null,
				isSameDirectory,
				helperParentLabel: (tab) =>
					tab.spawnedBy ? helperParentLabel(tab) : null,
			});
		},
		getSort: () => plugin.settings.tabListSort,
		setSort: (tabListSort) =>
			void plugin.settingsService.updateSettings({ tabListSort }),
		getViewDoc: () => view.containerEl.ownerDocument,
		focusView: () => view.focus(),
		onModalChange: (modal) => view.setTabListModal(modal),
	});
	const openTabList = tabListPanel.open;
	useEffect(() => {
		view.setOpenTabList(openTabList);
	}, [view, openTabList]);

	// ============================================================
	// Render
	// ============================================================
	// Zero-tab landing (Decision 1): every tab is closed → show a neutral
	// resting screen and hide the tab bar. A restart restores here too, since
	// useTabManager honors a restored empty tab set (Decision 5).
	if (tabs.length === 0) {
		// The first-run card replaces the composer when the default agent
		// isn't usable (design C § 6 Landing); otherwise the composer landing.
		const landingPrompts = matchPromptsForNote(
			plugin.quickPromptLibrary.getPrompts(),
			buildLandingNoteContext(plugin),
		);
		const agentPicker = deriveAgentPickerOptions({
			available: plugin.getAvailableAgents(),
			detected: firstRunSnapshot.facts?.ready ?? null,
			defaultAgentId: plugin.settings.defaultAgentId,
		});
		return (
			<div
				style={{
					display: "flex",
					flexDirection: "column",
					height: "100%",
				}}
			>
				{shownWhatsNew}
				{landingFirstRun.card ? (
					<div className="agent-client-zero-tab-landing-center agent-client-first-run-landing">
						<FirstRunCardView
							card={landingFirstRun.card}
							onAction={landingFirstRun.onAction}
							copied={landingFirstRun.copied}
						/>
					</div>
				) : (
					<ZeroTabLanding
						plugin={plugin}
						view={view}
						vaultService={vaultService}
						agentLabel={
							plugin
								.getAvailableAgents()
								.find(
									(a) =>
										a.id === plugin.settings.defaultAgentId,
								)?.displayName ?? plugin.settings.defaultAgentId
						}
						agentId={plugin.settings.defaultAgentId}
						quickPrompts={landingPrompts}
						onLaunch={(text, notes) =>
							handleOpenInNewTab(text, {
								send: true,
								foreground: true,
								contextNotes: notes,
							})
						}
						showAgentPicker={agentPicker.show}
						onNewChatWithAgent={handleLandingAddTabWithAgent}
						onOpenHistory={landingHistory.openLandingHistory}
					/>
				)}
			</div>
		);
	}

	// One prop object for whichever tab surface the setting picks, so the
	// strip and the rail always get the same actions.
	const tabSurfaceProps: TabBarProps = {
		tabs,
		activeTabId,
		onSelectTab: tabManager.setActiveTab,
		onAddTab: handleAddTab,
		onCloseTab: handleCloseTab,
		onCloseOtherTabs: handleCloseOtherTabs,
		onCloseTabsToRight: handleCloseTabsToRight,
		onRenameTab: handleRenameTab,
		onAiRenameTab: (tabId) => void handleAiRenameTab(tabId),
		aiRenamingTabIds,
		getAiRenameAffordance: (tabId) =>
			tabHandlesRef.current
				.get(tabId)
				?.getAiRenameAffordance(aiRenamingRef.current.has(tabId)) ?? {
				kind: "enabled",
			},
		onCopyChatLink: handleCopyChatLink,
		onMoveTab: tabManager.moveTab,
		onAddTabWithAgent: handleAddTabWithAgent,
		onOpenTabList: openTabList,
		onRegisterTabListAnchor: handleRegisterTabListAnchor,
		helperParentLabel,
	};

	return (
		<TabsLayout
			tabDisplay={tabDisplay}
			strip={<TabBar {...tabSurfaceProps} />}
			rail={
				<TabRail
					{...tabSurfaceProps}
					settingsStore={plugin.settingsService}
				/>
			}
			notice={shownWhatsNew}
		>
			{tabs.map((tab) => (
				<div
					key={tab.tabId}
					className="agent-client-tab-panel"
					style={{
						display: tab.tabId === activeTabId ? "flex" : "none",
						flexDirection: "column" as const,
						flex: 1,
						minHeight: 0,
					}}
				>
					<TabErrorBoundary
						tabId={tab.tabId}
						onError={(tabId) =>
							handleTabStateChange(tabId, "error")
						}
						onRetry={(tabId) => tabManager.resetTab(tabId)}
					>
						<TabPanel
							plugin={plugin}
							acpClient={getOrCreateClient(tab.tabId)}
							vaultService={vaultService}
						>
							<ChatPanel
								viewId={tab.tabId}
								tabOrigin={tab.origin}
								tabLabel={tab.label}
								tabLabelIsDefault={tab.labelIsDefault === true}
								tabLabelIsCustom={tab.labelIsCustom === true}
								spawnedBy={tab.spawnedBy ?? null}
								helperParent={helperParentFor(tab)}
								onRevealHelperParent={() => revealHelperParent(tab)}
								onReviewInHelperParent={() => reviewInHelperParent(tab)}
								onHelperDeparted={(helperId) =>
									handleHelperDeparted(tab.tabId, helperId)
								}
								workingDirectory={
									restoredCwdByTabId[tab.tabId] ??
									seededCwdByTabId[tab.tabId]
								}
								onOpenNewChat={openNewChatFromHelperTab}
								restoredModeId={restoredModeByTabId[tab.tabId]}
								restoredUnseen={unseenPersistence.seedFor(tab.tabId)}
								onUnseenChange={(unseen) =>
									unseenPersistence.report(tab.tabId, unseen)
								}
								restoredKiroEngine={restoredEngineByTabId[tab.tabId]}
								restoredRecordId={persistedRecordIdsRef.current.get(
									tab.tabId,
								)}
								initialAgentId={tab.agentId}
								viewHost={view}
								isActive={tab.tabId === activeTabId}
								onRegisterCallbacks={(callbacks) => {
									tabHandlesRef.current.set(
										tab.tabId,
										callbacks,
									);
									if (tab.tabId === activeTabId) {
										activeCallbacksRef.current = callbacks;
									}
								}}
								onAgentIdChanged={(agentId) => {
									// Update the persisted source of truth, then
									// mirror to Obsidian view-state (TP-I05 / D1).
									tabManager.setTabAgent(tab.tabId, agentId);
									view.setAgentId(agentId);
									whatsNewHold.onAgentChanged(tab.tabId, agentId);
								}}
								onStateChange={(state) =>
									handleTabStateChange(tab.tabId, state)
								}
								onSessionStarted={(agentId) =>
									whatsNewHold.onSessionStarted(tab.tabId, agentId)
								}
								onLabelChange={(label) =>
									handleTabLabelChange(tab.tabId, label)
								}
								onRecordIdChange={(recordId) =>
									handleRecordIdChange(tab.tabId, recordId)
								}
								onSessionIdChange={(sessionId) =>
									handleSessionIdChange(tab.tabId, sessionId)
								}
								onSessionReset={() => handleSessionReset(tab.tabId)}
								isAiRenaming={aiRenamingTabIds.has(tab.tabId)}
								findTabBySessionId={findTabBySessionId}
								onSwitchToTab={tabManager.setActiveTab}
								onCloseTab={tabManager.removeTab}
								onCloseSelf={() => handleCloseTab(tab.tabId)}
								onOpenSessionInTab={openSessionInTab}
								onSetTabLabelCustom={(tabId, label) =>
									tabManager.setTabLabel(tabId, label, true)
								}
								restoredSessionId={
									reopenPayload[tab.tabId]?.sessionId ??
									persistedSessionIdsRef.current.get(
										tab.tabId,
									) ??
									null
								}
								restoredForkSessionId={
									forkPayload[tab.tabId]?.sessionId ?? null
								}
								restoredForkTitle={
									forkPayload[tab.tabId]?.title
								}
								restoredAgentTitle={
									reopenPayload[tab.tabId]?.agentTitle
								}
								restoredHelperLoad={
									reopenPayload[tab.tabId]?.helperLoad
								}
								restoredMessages={resolveSeededMessages({
									restore: reopenPayload[tab.tabId],
									fork: forkPayload[tab.tabId],
									persistedMessages:
										tabPersistence.restoredMessages[
											tab.tabId
										],
								})}
								restoredContextNotes={resolveSeededContextNotes(
									{
										restore: reopenPayload[tab.tabId],
										fork: forkPayload[tab.tabId],
										persistedContextNotes:
											tabPersistence.restoredContextNotes[
												tab.tabId
											],
										launchContextNotes:
											pendingPromptByTab[tab.tabId]
												?.contextNotes,
									},
								)}
								historyRecoverable={
									!!tabPersistence.recoverableTabs[tab.tabId]
								}
								restoredDraft={restoredDraftByTabId[tab.tabId]}
								onDraftChange={bumpDraftSignature}
								onOpenInNewTab={handleOpenInNewTab}
								initialPrompt={pendingPromptByTab[tab.tabId]}
								initialModeRequest={
									pendingPromptByTab[tab.tabId]?.modeId
								}
							/>
						</TabPanel>
					</TabErrorBoundary>
				</div>
			))}
		</TabsLayout>
	);
}

// ============================================================================
// ChatView State
// ============================================================================

/** State stored for view persistence */
interface ChatViewState extends Record<string, unknown> {
	initialAgentId?: string;
}

// ============================================================================
// ChatView Class
// ============================================================================

export class ChatView extends ItemView implements IChatViewContainer {
	private root: Root | null = null;
	private plugin: AgentClientPlugin;
	private logger: Logger;
	/** Unique identifier for this view instance */
	readonly viewId: string;
	/** View type for IChatViewContainer */
	readonly viewType: ChatViewType = "sidebar";
	/** Initial agent ID passed via state */
	private initialAgentId: string | null = null;
	/** Callbacks to notify React when agentId is restored */
	private agentIdRestoredCallbacks: Set<(agentId: string) => void> =
		new Set();

	// Services owned by this class
	/** @internal Exposed to ChatComponent for context creation */
	vaultService!: VaultService;

	// Callbacks from ChatPanel for IChatViewContainer delegation
	private callbacks: ChatPanelCallbacks | null = null;

	// Tab manager reference (set by React component)
	private tabManagerRef: ReturnType<typeof useTabManager> | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: AgentClientPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.logger = getLogger();
		this.navigation = false;
		this.viewId = (leaf as { id?: string }).id ?? crypto.randomUUID();

		// Focus-scoped Cmd+W interception. Obsidian activates this scope only
		// while this view is focused, so it does not affect Cmd+W elsewhere.
		// We always preventDefault (return false) and own the close decision —
		// no reliance on scope fall-through to the global workspace:close.
		// This is the only sanctioned close-interception path: there is no
		// Obsidian API hook to gate WorkspaceLeaf.detach() (pane-menu Close,
		// "Close all", and programmatic detach are not catchable here — undo
		// close tab covers post-hoc recovery for those).
		// See [[ACP Confirm Close With Multiple Tabs]].
		this.scope = new Scope(this.plugin.app.scope);
		this.scope.register(["Mod"], "w", () => {
			this.handleCloseRequest();
			return false;
		});
	}

	getViewType() {
		return VIEW_TYPE_CHAT;
	}

	getDisplayText() {
		return "Agent console";
	}

	getIcon() {
		return "agent-console";
	}

	getState(): ChatViewState {
		return {
			initialAgentId: this.initialAgentId ?? undefined,
		};
	}

	async setState(
		state: ChatViewState,
		result: { history: boolean },
	): Promise<void> {
		const previousAgentId = this.initialAgentId;
		this.initialAgentId = state.initialAgentId ?? null;
		await super.setState(state, result);

		if (this.initialAgentId && this.initialAgentId !== previousAgentId) {
			this.agentIdRestoredCallbacks.forEach((cb) =>
				cb(this.initialAgentId!),
			);
		}
	}

	getInitialAgentId(): string | null {
		return this.initialAgentId;
	}

	setAgentId(agentId: string): void {
		this.initialAgentId = agentId;
		this.app.workspace.requestSaveLayout();
	}

	onAgentIdRestored(callback: (agentId: string) => void): () => void {
		this.agentIdRestoredCallbacks.add(callback);
		return () => {
			this.agentIdRestoredCallbacks.delete(callback);
		};
	}

	// ============================================================
	// Tab Manager (set by React component)
	// ============================================================

	setTabManager(manager: ReturnType<typeof useTabManager> | null): void {
		this.tabManagerRef = manager;
	}

	// Tab persistence flush (set by React component)
	private flushSaveFn: (() => Promise<void>) | null = null;

	setFlushSave(fn: () => Promise<void>): void {
		this.flushSaveFn = fn;
	}

	// I193: awaited flush of pending session-message writes across all
	// tabs, set by the React component. Mirrors flushSaveFn (tab-state) so
	// onClose can guarantee the message tail is durable before unmount.
	private flushSessionSavesFn: (() => Promise<void>) | null = null;

	setFlushSessionSaves(fn: () => Promise<void>): void {
		this.flushSessionSavesFn = fn;
	}

	/** Add a new tab (for Obsidian commands) */
	addTab(agentId?: string): void {
		if (this.tabManagerRef) {
			this.tabManagerRef.addTab(
				agentId ?? this.plugin.settings.defaultAgentId,
			);
		}
	}

	/** Get the active tab's ID (used as viewId by ChatPanel) */
	getActiveTabId(): string {
		return this.tabManagerRef?.activeTabId ?? this.viewId;
	}

	// F13: reopen-closed + capture-aware close, registered by the React
	// component (ChatComponent) via the effect that also calls setTabManager.
	private reopenClosedTabFn: (() => void) | null = null;
	private closeActiveTabFn: (() => void) | null = null;
	// Searchable tab list: the opener (registered by ChatComponent), the
	// chevron getter (registered by TabBar / TabRail) and the open panel,
	// which onClose closes first.
	private openTabListFn: ((anchorEl: HTMLElement | null) => void) | null =
		null;
	private tabListAnchorFn: (() => HTMLElement | null) | null = null;
	private tabListModal: TabListModal | null = null;
	/** The open bulk-close confirmation, closed first in onClose. */
	private bulkCloseModal: ConfirmBulkCloseModal | null = null;
	/** The open §7 helper-close confirmation, closed first in onClose. */
	private helperCloseModal: ConfirmHelperCloseModal | null = null;
	private countWorkingHelpersFn: (() => number) | null = null;
	private tabListRequest = 0;

	setReopenClosedTab(fn: () => void): void {
		this.reopenClosedTabFn = fn;
	}

	setCloseActiveTab(fn: () => void): void {
		this.closeActiveTabFn = fn;
	}

	private aiRenameActiveTabFn: (() => void) | null = null;

	/** F15 — register the "Rename with AI" handler for the active tab. */
	setAiRenameActiveTab(fn: () => void): void {
		this.aiRenameActiveTabFn = fn;
	}

	/** F15 — rename the active tab with AI (for the Obsidian command). */
	aiRenameActiveTab(): void {
		this.aiRenameActiveTabFn?.();
	}

	/** Reopen the most-recently-closed tab and restore its conversation (F13). */
	reopenClosedTab(): void {
		this.reopenClosedTabFn?.();
	}

	private sessionHolderSource:
		| ((sessionId: string) => SessionHolder | null)
		| null = null;

	/** [[Agent-Spawned Sessions]] §1: registered by ChatComponent. */
	setSessionHolderSource(
		fn: ((sessionId: string) => SessionHolder | null) | null,
	): void {
		this.sessionHolderSource = fn;
		// I433: rows that rendered before this view's source existed re-read.
		this.plugin.viewRegistry.notifyHoldersChanged();
	}

	findSessionHolder(sessionId: string): SessionHolder | null {
		return this.sessionHolderSource?.(sessionId) ?? null;
	}

	private tabHolderSource: ((tabId: string) => SessionHolder | null) | null =
		null;

	/** [[Agent-Spawned Sessions]] §2 Marking: registered by ChatComponent. */
	setTabHolderSource(fn: ((tabId: string) => SessionHolder | null) | null): void {
		this.tabHolderSource = fn;
		this.plugin.viewRegistry.notifyHoldersChanged();
	}

	findTab(tabId: string): SessionHolder | null {
		return this.tabHolderSource?.(tabId) ?? null;
	}

	private helperParentSource: ((sessionId: string) => HelperParent | null) | null =
		null;

	/** b3 §2 `findHelperParent`: registered by ChatComponent. */
	setHelperParentSource(
		fn: ((sessionId: string) => HelperParent | null) | null,
	): void {
		this.helperParentSource = fn;
	}

	findHelperParent(sessionId: string): HelperParent | null {
		return this.helperParentSource?.(sessionId) ?? null;
	}

	private sessionKeeperSource:
		| ((sessionId: string) => Array<{ keeper: SessionKeeper; kept: KeptFacts }>)
		| null = null;

	/** I420 part 1 §1 `findSessionKeepers`: registered by ChatComponent. */
	setSessionKeeperSource(
		fn: ((sessionId: string) => Array<{ keeper: SessionKeeper; kept: KeptFacts }>) | null,
	): void {
		this.sessionKeeperSource = fn;
	}

	findSessionKeepers(sessionId: string): Array<{ keeper: SessionKeeper; kept: KeptFacts }> {
		return this.sessionKeeperSource?.(sessionId) ?? [];
	}

	private liveSessionIdsSource: (() => string[]) | null = null;

	/** I202 review: registered by ChatComponent; see liveSessionIds(). */
	setLiveSessionIdsSource(fn: () => string[]): void {
		this.liveSessionIdsSource = fn;
	}

	/** Session ids of this panel's open and reopenable closed tabs. */
	liveSessionIds(): string[] {
		return this.liveSessionIdsSource?.() ?? [];
	}

	/** Register the tab-list opener (called by ChatComponent). */
	setOpenTabList(fn: (anchorEl: HTMLElement | null) => void): void {
		this.openTabListFn = fn;
	}

	/** Register the chevron getter (called by TabBar / TabRail on mount). */
	setTabListAnchor(fn: () => HTMLElement | null): void {
		this.tabListAnchorFn = fn;
	}

	/** False once the React tree (and its tab manager) has unmounted. */
	hasTabManager(): boolean {
		return this.tabManagerRef !== null;
	}

	/**
	 * Confirm a bulk close (Close others / Close to the right). The view
	 * owns the modal so onClose can close it, and `run` does nothing once
	 * the tab manager is gone (panel unmounted while the modal was open).
	 */
	/**
	 * [[Agent-Spawned Sessions]] §7: confirm a close that stops working
	 * helpers, when no multi-tab or bulk confirm shows. View-owned like the
	 * bulk confirm, so onClose closes it and `run` does nothing once the tab
	 * manager is gone.
	 */
	confirmHelperClose(
		workingHelpers: number,
		scope: "tab" | "chats",
		run: () => void,
	): void {
		this.helperCloseModal?.close();
		const modal = new ConfirmHelperCloseModal(
			this.plugin.app,
			workingHelpers,
			scope,
			() => {
				if (this.tabManagerRef) run();
			},
		);
		this.helperCloseModal = modal;
		modal.open();
	}

	/** Set by the React tree: working helpers on this view's tabs (§7). */
	setCountWorkingHelpers(fn: (() => number) | null): void {
		this.countWorkingHelpersFn = fn;
	}

	confirmBulkClose(summary: BulkCloseSummary, run: () => void): void {
		this.bulkCloseModal?.close();
		const modal = new ConfirmBulkCloseModal(this.plugin.app, summary, () => {
			if (this.tabManagerRef) run();
		});
		this.bulkCloseModal = modal;
		modal.open();
	}

	/** The open tab list panel, or null (set by useTabListPanel). */
	setTabListModal(modal: TabListModal | null): void {
		this.tabListModal = modal;
	}

	/** True while this view's leaf is still in the workspace. */
	isAttached(): boolean {
		return this.app.workspace
			.getLeavesOfType(VIEW_TYPE_CHAT)
			.includes(this.leaf);
	}

	/**
	 * Open the tab list for the show-tab-list command: reveal the view, wait
	 * until the chevron's rect is non-zero and unchanged across two frames
	 * (a sidebar expand animates its width), up to 300 ms, then open anchored
	 * under it; past 300 ms, open centered.
	 */
	showTabList(): void {
		if (this.tabListModal && !this.tabListModal.isGone()) return;
		// Zero tabs: the landing has no chevron and nothing to list.
		if ((this.tabManagerRef?.tabs.length ?? 0) === 0) return;
		const request = ++this.tabListRequest;
		const isCurrent = () =>
			request === this.tabListRequest && this.isAttached();
		void this.app.workspace.revealLeaf(this.leaf).then(() => {
			if (!isCurrent()) return;
			waitForTabListAnchor({
				getAnchor: () => this.tabListAnchorFn?.() ?? null,
				isCurrent,
				win: this.containerEl.ownerDocument.defaultView ?? window,
				onReady: (anchorEl) => this.openTabListFn?.(anchorEl),
			});
		});
	}

	/** Close the active tab (for Obsidian commands) */
	closeActiveTab(): void {
		// Prefer the React-registered handler so a command-driven close
		// captures a recently-closed record (F13) and removes the ACP client,
		// matching the UI close path. Fall back to the direct tabManager path
		// only before registration completes.
		if (this.closeActiveTabFn) {
			this.closeActiveTabFn();
			return;
		}
		if (this.tabManagerRef) {
			const tabId = this.tabManagerRef.activeTabId;
			// I388: retire the closed tab's client here too, so nothing still
			// in flight can start its agent.
			void this.plugin.removeAcpClient(tabId);
			this.tabManagerRef.removeTab(tabId);
		}
	}

	/**
	 * Handle a focused Cmd+W on this panel. If the panel has multiple chats
	 * and the setting is on, confirm before tearing them all down; otherwise
	 * close immediately (faithful replication of Cmd+W-closes-this-leaf).
	 * Fails open: if tab state is not yet available, close normally.
	 */
	private handleCloseRequest(): void {
		const tabCount = this.tabManagerRef?.tabs.length ?? 0;
		const enabled = this.plugin.settings.confirmCloseWithMultipleTabs;
		// §7: the helper line joins the multi-tab confirm, or asks alone.
		const plan = planCloseConfirm({
			count: tabCount,
			enabled,
			workingHelpers: this.countWorkingHelpersFn?.() ?? 0,
		});
		const detach = () => this.leaf.detach();
		switch (plan.kind) {
			case "none":
				detach();
				return;
			case "tabs":
				new ConfirmCloseModal(
					this.plugin.app,
					tabCount,
					detach,
					plan.workingHelpers,
				).open();
				return;
			case "helpers":
				this.confirmHelperClose(
					plan.workingHelpers,
					tabCount > 1 ? "chats" : "tab",
					detach,
				);
				return;
		}
	}

	/** Switch to next tab (for Obsidian commands) */
	nextTab(): void {
		this.tabManagerRef?.nextTab();
	}

	/** Switch to previous tab (for Obsidian commands) */
	prevTab(): void {
		this.tabManagerRef?.prevTab();
	}

	// ============================================================
	// Callbacks from ChatPanel
	// ============================================================

	setCallbacks(callbacks: ChatPanelCallbacks): void {
		this.callbacks = callbacks;
	}

	// All-tabs broadcast handle accessor (set by React component, F11)
	private tabHandlesAccessor: (() => IChatTabHandle[]) | null = null;

	setTabHandlesAccessor(fn: () => IChatTabHandle[]): void {
		this.tabHandlesAccessor = fn;
	}

	// New-tab opener for `obsidian://agent-console` fires (set by the React
	// component; works with zero tabs open).
	private openPromptInNewTabFn:
		| ((text: string, opts: NewTabPromptOpts) => void)
		| null = null;

	setOpenPromptInNewTab(
		fn: ((text: string, opts: NewTabPromptOpts) => void) | null,
	): void {
		this.openPromptInNewTabFn = fn;
	}

	// Chat-link bridge (set by the React component; [[Agent Console Chat ID]]).
	private openChatBridge: OpenChatBridge | null = null;

	setOpenChat(bridge: OpenChatBridge | null): void {
		this.openChatBridge = bridge;
	}

	/** The panel's chat-link bridge; null before it registers and after unmount. */
	getOpenChat(): OpenChatBridge | null {
		return this.openChatBridge;
	}

	/** True once the React tree has registered its new-tab opener. */
	hasPromptOpener(): boolean {
		return this.openPromptInNewTabFn !== null;
	}

	/** Open a new tab seeded with `text`. False when the view isn't mounted yet. */
	openPromptInNewTab(text: string, opts: NewTabPromptOpts): boolean {
		if (!this.openPromptInNewTabFn) return false;
		this.openPromptInNewTabFn(text, opts);
		return true;
	}

	getTabHandles(): IChatTabHandle[] {
		return this.tabHandlesAccessor?.() ?? [];
	}

	getDisplayName(): string {
		return this.callbacks?.getDisplayName() ?? t("chat.tabs.chatFallback");
	}

	getInputState(): ChatInputState | null {
		return this.callbacks?.getInputState() ?? null;
	}

	setInputState(state: ChatInputState): void {
		this.callbacks?.setInputState(state);
	}

	async sendMessage(): Promise<boolean> {
		return (await this.callbacks?.sendMessage()) ?? false;
	}

	canSend(): boolean {
		return this.callbacks?.canSend() ?? false;
	}

	async cancelOperation(): Promise<void> {
		await this.callbacks?.cancelOperation();
	}

	/** Open the active tab's Session History modal (open-session-history command). */
	openSessionHistory(): void {
		this.callbacks?.openHistory();
	}

	runQuickPrompt(prompt: QuickPrompt, gesture: QuickPromptGesture): void {
		this.callbacks?.runQuickPrompt(prompt, gesture);
	}

	startQuickPromptSearch(): void {
		this.callbacks?.startQuickPromptSearch();
	}

	saveComposerAsQuickPrompt(): void {
		this.callbacks?.saveComposerAsQuickPrompt();
	}

	// ============================================================
	// IChatViewContainer Implementation
	// ============================================================

	onActivate(): void {
		this.logger.log(`Activated: ${this.viewId}`);
	}

	onDeactivate(): void {
		this.logger.log(`Deactivated: ${this.viewId}`);
	}

	revealOwningLeaf(): void {
		void this.app.workspace.revealLeaf(this.leaf).then(() => {
			// revealLeaf surfaces the leaf and its owning vault window;
			// setActiveLeaf({ focus: true }) moves keyboard focus and
			// foregrounds that window via Obsidian's own machinery, instead
			// of the race-prone Electron BrowserWindow.focus() (I52
			// recurrence 2026-07-06). No composer focus here — a
			// notification click should surface the tab, not steal the caret.
			this.app.workspace.setActiveLeaf(this.leaf, { focus: true });
		});
	}

	focus(): void {
		void this.app.workspace.revealLeaf(this.leaf).then(() => {
			// revealLeaf shows the leaf but does not move keyboard focus to it
			// (I136 H2); setActiveLeaf does. Defer the composer focus one frame
			// so it lands after Obsidian activates the leaf (H3).
			this.app.workspace.setActiveLeaf(this.leaf, { focus: true });
			window.requestAnimationFrame(() =>
				focusActiveTabComposer(this.containerEl),
			);
		});
	}

	hasFocus(): boolean {
		return this.containerEl.contains(activeDocument.activeElement);
	}

	expand(): void {
		// Sidebar views don't have expand/collapse state
	}

	collapse(): void {
		// Sidebar views don't have expand/collapse state
	}

	getContainerEl(): HTMLElement {
		return this.containerEl;
	}

	onOpen() {
		const container = this.containerEl.children[1];
		container.empty();

		// VaultService is shared across all tabs in this view
		this.vaultService = new VaultService(this.plugin);

		this.root = createRoot(container);
		this.root.render(
			<ChatComponent
				plugin={this.plugin}
				view={this}
				viewId={this.viewId}
			/>,
		);

		this.plugin.viewRegistry.register(this);
		return Promise.resolve();
	}

	async onClose(): Promise<void> {
		this.logger.log("onClose() called");

		// The tab list panel goes first, before any awaited flush, so it can't
		// act on a view that is closing.
		this.tabListRequest++;
		this.tabListModal?.close();
		this.bulkCloseModal?.close();
		this.bulkCloseModal = null;
		this.helperCloseModal?.close();
		this.helperCloseModal = null;

		// Flush tab persistence before unmounting React (U30, T07)
		if (this.flushSaveFn) {
			try {
				await this.flushSaveFn();
			} catch (e) {
				this.logger.error("flushSave error:", e);
			}
		}

		// I193: flush pending session-message writes (awaited) before
		// unmount so the final turn is durable on quit/reload. The unmount
		// below also fires useDebouncedSessionSave's flush, but that write is
		// fire-and-forget — only this awaited flush guarantees it lands
		// before onClose resolves.
		if (this.flushSessionSavesFn) {
			try {
				await this.flushSessionSavesFn();
			} catch (e) {
				this.logger.error("flushSessionSaves error:", e);
			}
		}

		// Reopen-restore: snapshot this leaf's just-saved tab set onto the
		// plugin's recently-closed stack so a fresh ChatView leaf opened later
		// in the same session can adopt it. flushSave above wrote this leaf's
		// entry to settings (updateSettings keeps plugin.settings in sync), so
		// read it back and capture. buildClosedLeafRecord skips a trivial lone
		// idle tab. Gated on the same setting as restart-restore (Decision #1).
		// See [[ACP Restore Tabs on View Reopen]].
		if (this.plugin.settings.restoreTabsOnStartup) {
			const entry = this.plugin.settings.perLeafTabStates?.find(
				(s) => s.leafId === this.viewId,
			);
			if (entry) {
				this.plugin.captureClosedLeaf(buildClosedLeafRecord(entry));
			}
		}

		this.plugin.viewRegistry.unregister(this.viewId);

		// React cleanup handles per-tab AcpClient disconnection
		if (this.root) {
			this.root.unmount();
			this.root = null;
		}

		this.vaultService?.destroy();
		this.tabManagerRef = null;
		this.flushSaveFn = null;
		this.flushSessionSavesFn = null;
	}
}
