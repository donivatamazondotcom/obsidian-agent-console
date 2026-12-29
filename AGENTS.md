# Agent Console — AI Agent Onboarding Guide

> Read this file before making code changes. It's the authoritative reference for the architecture, data flow, and conventions of this codebase. Applies equally to Kiro CLI, Claude Code, Codex, Copilot, Gemini, or any other AI assistant working on the project.

## Overview

Obsidian plugin for parallel AI agent interaction (Kiro CLI, Claude Code, Codex, Gemini CLI, OpenCode, Antigravity CLI, custom agents) via the Agent Client Protocol (ACP). Optimized for tabbed multi-session UX so users can run several agents at once without losing context.

**Tech**: React 18, TypeScript, Obsidian API, Agent Client Protocol (ACP)

## Repository

| Field        | Value                                                                                                |
| ------------ | ---------------------------------------------------------------------------------------------------- |
| Repo         | https://github.com/donivatamazondotcom/obsidian-agent-console                                        |
| Plugin id    | `agent-console`                                                                                      |
| License      | Apache-2.0                                                                                           |
| Maintainer   | Vinod Panicker                                                                                       |
| Forked from  | [RAIT-09/obsidian-agent-client](https://github.com/RAIT-09/obsidian-agent-client) (Apache-2.0)       |

This is a separately-distributed fork that adds tabbed multi-session UX. The codebase is mostly the upstream's, with a tab layer on top and a rebranded plugin identity. See `NOTICE` for full attribution, `RELEASING.md` for the release process, and `CONTRIBUTING.md` for contribution conventions.

## Architecture

```
src/
├── types/                       # Type definitions (no logic, no dependencies)
│   ├── chat.ts                  # ChatMessage, MessageContent, PromptContent, AttachedFile, ActivePermission
│   ├── session.ts               # ChatSession, SessionUpdate (15-type union, incl. EngineTurnEffectUpdate and SessionNotificationUpdate), SessionInfo, AgentCapabilities (normalized) + RawAgentCapabilities
│   ├── chat-link.ts             # Chat links (Chat ID): OpenChatBridge (boundChatIds/switchTo/openFromHistory), BoundChat, LiveChatLeaf, OpenRecordResult, ChatLinkRateLimitState + the chat-link handler's structural input types
│   ├── agent.ts                 # AgentConfig, agent settings (Kiro/Claude/Codex/Gemini/OpenCode/Antigravity/Custom)
│   ├── errors.ts                # AcpError, ProcessError, ErrorInfo
│   ├── chat-time.ts             # Chat Timestamps: DayBounds, DaySnapshot, StampDateScope, StampAge (shared by utils, resolvers and services without a backwards layer edge); PR 3: TerminalTiming, LiveTurnClock, TurnActivity
│   ├── tab-search.ts            # Searchable tab list types: TabListSort (+ TAB_LIST_SORTS, default), FieldMatch / FieldScorer, TabSearchCandidate, RankedTabSearchResult, TabSnapshot
│   ├── tab.ts                   # Tab type definitions (TabState, TabIcon, per-tab session ref) + TabSessionState lifecycle union (moved from hooks/ so resolvers/services need no hooks edge)
│   ├── vault.ts                 # NoteMetadata — vault file metadata (moved from services/vault-service so leaf modules need no services edge; re-exported there)
│   ├── title-strategy.ts        # TitleStrategy union + dropdown options (F03 session-title setting)
│   ├── quick-prompt.ts          # QuickPrompt + QuickPromptFileInput (Quick Prompts feature)
│   ├── mcp-auth.ts              # MCP OAuth domain events (McpAuthEvent, PendingMcpAuth) — connection-scoped, dedicated channel
│   ├── picker.ts                # Unified picker view model: PickerItem / PickerInstruction / PickerMarker (view) + ActivePicker / ResolvedPicker / PickerKeyCapabilities (keyboard routing) + PickerSource / PickerState / PickerTriggerContext (Tier 3 state machine) (Unified Picker Control)
│   └── obsidian-internals.d.ts  # Obsidian API declarations not in @types/obsidian
├── acp/                         # ACP protocol (SDK dependency confined here)
│   ├── acp-client.ts            # Process lifecycle, UI-facing API (AcpClient class)
│   ├── acp-handler.ts           # SDK event handler + sessionId filter + listener broadcast; flags tool output updates (carriesOutput) from _meta
│   ├── mcp-auth-parsers.ts      # Params parsers for _kiro.dev/mcp/* extension notifications (validate at edge)
│   ├── claude-code-replay.ts    # Claude Code replay shape: `[@name](uri)` mention text back to a resource_link chip (I242)
│   ├── load-error.ts            # classifyLoadError: a session/load JSON-RPC rejection ("no such session") vs a transport failure, so SDK errors stay in acp/ (I282); classifyPromptError + PromptConnectionClosedError: a prompt rejected because the SDK closed the connection (I478)
│   ├── kiro-startup-failure.ts  # D3: an older kiro-cli rejecting --agent-engine=v3 (exit code + stderr, never the version) → "Kiro CLI needs an update"
│   ├── kiro-v3.ts               # Kiro CLI V3 adapter: launch-arg rewrite, initialize capabilities (hooks opt-in), per-session mode/model/effort and session tools (`sessionTools.awareness` on `session/new`, [[Agent-Spawned Sessions]]), resource-link adapter + its `<attached_file>` replay inverse (I220/I222)
│   ├── type-converter.ts        # ACP SDK ↔ internal type conversion; capability normalizer (toAgentCapabilities)
│   ├── update-kinds.ts          # Stable session/update kinds; drops other kinds from the incoming stream (I459)
│   ├── permission-handler.ts    # Permission queue, auto-approve, Promise resolution
│   ├── engine-turn.ts           # Agent-Spawned Sessions §3: pure reducer for engine-started turns from Kiro V3 turn markers (turn_start/turn_end by turnId), prompt and load windows, Stop vs settle
│   ├── helper-sessions.ts       # Agent-Spawned Sessions §1/§8: pure helper registry (current turn, interactions, spawns, links, isWorking, owed replies for I415's no-reply row and the agent's no-reply count), bounded pending queue, decideUnownedTurnStart; Helper adapter architecture: per-helper adapter traits (HelperTraits, KIRO_V3_TRAITS, isValidTraitSet, helperTraitsOf), written at link
│   ├── subagent-sessions.ts     # Claude Code Helpers §2: the ACP adapter recorder (ACP_CHILD_TRAITS, applySubagentUpdate, unlinkAcpChildren, setSameFolder): ACP subagent_update → registry facts
│   ├── child-history.ts         # Claude Code sub-agent tabs §1: ChildHistories, each mirror helper's bounded kept history (1,000 items / 2M chars per child, 20M per connection)
│   ├── kiro-session-parsers.ts  # Kiro V3 session-tool wire shapes: turn/interaction markers, spawn link and permission, _kiro/session/notify, _kiro/sessions/changed parsers; readKiroOutputId (per-output chunk ID, I429)
│   ├── stop-kind.ts             # toTurnStopKind — ACP StopReason → TurnStopKind at the acp/ edge; an unknown or missing value maps to `unknown` (Tab Attention States)
│   ├── process-teardown.ts      # teardownProcessTree — single owner of agent teardown (I211): snapshot tree, stdin EOF, group SIGTERM, grace, SIGKILL snapshot survivors incl. own-group MCP servers
│   ├── terminal-handler.ts      # Terminal process create/output/kill; per-terminal timing (last output, exit, release) for tool-row times
│   └── __benchmarks__/
│       └── session-update.bench.ts  # Helper adapter architecture hot-path bar: sessionUpdate per-update cost (non-Kiro, Kiro V3, Kiro V3 with a routed helper)
├── i18n/                        # UI string localization boundary ([[Agent Console I18N]])
│   ├── index.ts                 # t(key, params) + initLocale + resolveLocale; locale resolved once at load (getLanguage or the Advanced language override)
│   ├── en.ts                    # Canonical English catalog (the key contract; as const)
│   ├── ko.ts                    # Korean catalog (factory-wrapped, partial, per-key English fallback)
│   ├── ja.ts                    # Japanese catalog (factory-wrapped, partial, per-key English fallback)
│   └── zh.ts                    # Simplified Chinese catalog (factory-wrapped, partial, per-key English fallback)
├── services/                    # Business logic (non-React, no React imports)
│   ├── vault-service.ts         # Vault access + fuzzy search + CM6 selection tracking
│   ├── notification-registry.ts # Owns every OS notification: constructs with a fresh tag, routes clicks (a closed tab's entry only raises the window), removes by id after an app-wide quiet minute (shared clock in window.localStorage), teardown + startup sweeps (I52 rounds 3–9)
│   ├── context-builder.ts       # Builds prompt context from crystallized notes
│   ├── context-validator.ts     # Context-note data-model invariant enforcement (parse-at-edge)
│   ├── session-metadata.ts      # Session metadata write resolution (history entry on turn-end) + title-precedence resolver (deriveSessionRecordTitle)
│   ├── session-search.ts        # Pure full-text search engine over saved sessions (extract/index/match/snippet)
│   ├── settings-migration.ts    # One-time settings migration (autoMentionActiveNote → activeNoteAsDefaultContext)
│   ├── settings-service.ts      # Reactive settings store (observer pattern only)
│   ├── session-storage.ts       # Session metadata + message file I/O (sessions/*.json); the only evictor (saveSession, applyMaxSavedSessions) — evicted/deleted transcripts go to the trash (I202); capToolMediaForSave caps tool-result image/audio data at 2 MB per item and 10 MB per transcript, newest first (I459 C4)
│   ├── session-record.ts        # Record identity (I269): the savedSessions validator, the one-time recordId migration; re-exports findSessionRecord from utils/session-record-key
│   ├── chat-link-handler.ts     # createChatLinkHandler — the obsidian://agent-console-chat handler: 2 s rate limit + parse at fire time, runs one at a time, layout-ready wait, resolve across leaves/saved tab state/history, reveal + bridge wait, resolve again once, settle wait; every wait bounded by frames and 2 s of now() time, closed-leaf check, could-not-open releases the repeat (Chat ID D12, D14, D15)
│   ├── chat-link-copy.ts        # runChatLinkCopy — Copy link to chat: copy the link or the send-first notice, report a failed write, refocus through copy-chat-link (Chat ID D16)
│   ├── server-session-cache.ts  # The only reader/writer of serverSessionCache (last session/list per launch, keyed by agentLaunchKey, never agent id) + its settings-edge validation (I270)
│   ├── session-store.ts         # Single serialized writer of record for savedSessions metadata/title (I114), keyed by recordId (I269)
│   ├── system-prompt-store.ts   # The briefing each agent session got as ACP systemPrompt, deduplicated by content; bind, lookup, prune, validate (I459)
│   ├── helper-link-record.ts    # Agent-Spawned Sessions b3 delta-3: writeHelperLinkRecord, the one record write per `linked` event on either branch (recordHelperLink, or noteHelperLinked for an attach in place)
│   ├── helper-status-port.ts    # Agent-Spawned Sessions b3 delta-3 §14: createHelperStatusPort, the list/markNoted ports sendMessage uses for the helper status block, plus noReplies/markNoRepliesNoted (I415 a §3)
│   ├── kiro-ask-hint-store.ts   # I544 P3: createKiroAskHintStore, the plugin-level Got it flag for the "why Kiro asks" card line (vault local storage, useSyncExternalStore subscribers, storage-event sync)
│   ├── paste-and-send.ts        # Paste and send's clipboard step: runPasteAndSend (read → deliver or a no-text / couldn't-read notice) + createClipboardReader (Electron system clipboard, navigator fallback)
│   ├── helper-connection-store.ts # Agent-Spawned Sessions §7: per-parent-session store of attached tabs' active, draft and queued state, read by the parent's `helpers` hold
│   ├── turn-activity-store.ts   # Chat Timestamps PR 3: per-panel store for the live line and running-row texts (no React); ChatPanel's ticker is its only publisher; reset() keeps the header total; the line's title (an open tool call's name) is its own string
│   ├── local-day-store.ts       # Chat Timestamps: the plugin's one day store (today's local bounds + time zone) for useSyncExternalStore; per-view focus/visibility re-checks, one always-rescheduling midnight timer, dispose() on unload
│   ├── mcp-auth-manager.ts      # Single owner of pending MCP sign-in state + queue-aware Notice lifecycle
│   ├── settings-normalizer.ts   # Validation helpers + DEFAULT_SETTINGS + normalizeRawSettings (raw→typed mapping)
│   ├── session-helpers.ts       # Agent config building, API key injection (pure functions)
│   ├── helper-tray-source.ts    # I501: createChatHelperRowsSource — the tray's rows: the tab's own chat's helpers from the process that runs it (selectChatHelperRows), claimed roots cached per joined set + records snapshot
│   ├── agent-detection.ts       # First-run agent detection: detectAvailableAgents (probe commands; checkExistence for absolute commands incl. Windows PATHEXT; per-agent onResult), the pure fact probes detectReadyAgents / detectCliOnlyAgents / detectNodeAvailable / detectPathMissingAgents with the smoke markers (parseDetectionMarkers), and default-by-priority selection (pure)
│   ├── first-run-store.ts       # First-run facts store (design C): the detection caches, detection epoch, per-agent ready answers, setup registry and its settlement, the 600 ms Settings re-detect debounce; injected deps, `plugin.ts` delegates to it
│   ├── first-run-gate.ts        # First-run gate (design C): buildFirstRunCardInput / isFirstRunCardVisible (one definition of "a card is visible" for the card and every start and send gate), firstRunAgentsFrom, isBuiltInAgent, shouldHoldWhatsNew (pure)
│   ├── agent-installer.ts       # In-plugin agent install (first-run): one-line npm -g install; buildInstallEnv builds the PATH with buildAgentSearchPath from the store's global search inputs; called only from the first-run store; summarizeInstallFailure → guidance
│   ├── agent-packages.ts        # Built-in agent install metadata (npm package, docs setup slug, install-command form) — single source of truth
│   ├── builtin-agents.ts        # The one list of built-in agents (settings keys in presentation order) + ids and the per-agent detection input key (`detectionInputKey`) derived from it (I313); type-only imports, so the normalizer can use it
│   ├── session-state.ts         # Session state updates (legacy mode/model, config restore)
│   ├── message-state.ts         # Message array transforms (upsert, merge, streaming apply); replayed user text is stripped of injected blocks here (I222); an open text or thought block continues past rows from other sessions (findOpenBlockBehindRows, I429), unless Kiro V3's output ID says a new model output began
│   ├── message-sender.ts        # Prompt preparation + sending (pure functions)
│   ├── carried-over-preview.ts  # Cross-agent carry-over preview builder (pure)
│   ├── carry-over-builder.ts    # Carry-over transcript + content blocks for an agent switch or a fallback to a new session (pure)
│   ├── ai-title-service.ts      # F15 Rename with AI: local-transcript excerpt, title-only prompt, tolerant reply parse, requestAiTitle over the side-title port; I387: buildAiRenameDeps (ChatPanel's ref-read wiring) + runAiRename (decide → wake → decide → ask)
│   ├── retire-live-session.ts   # I210 executor for decideSessionIntent's `retire`: session/close the old session, or respawn (also the close-failed fallback). I259: first deletes a never-sent session (discardUnsentSession, ≤ 1 s, never throws); I470: a `none` respawns when `holdsSession()` (clientHoldsSessionToRetire) reads true at the retire step; retireClosedTabClient for tab close
│   ├── chat-exporter.ts         # Markdown export with frontmatter
│   ├── view-registry.ts         # Multi-view management, focus, broadcast
│   ├── register-chat-view.ts    # I157: guarded chat-view registration — a duplicate-view-type collision degrades to a notice, not an onload crash
│   ├── run-registrations.ts     # I157: onload resilience harness — runs each registration isolated so one failure can't abort the whole load
│   ├── migrate-legacy-view-type.ts # I157: lossless in-place re-home of panels persisted under the legacy "agent-client-chat-view" type (skipped when Agent Client owns it)
│   ├── session-dispatch-port.ts # Detached composer-independent send seam (canSendNow via ready+idle gate; a2ui actions dispatch here, never fireOrQueue)
│   ├── group-reopen.ts          # createGroupReopener — Reopen closed session tab flow: pop group, skip held chats, load 4 at a time, push back if the panel closed, insert; single-flight (pure)
│   ├── recently-closed-stack.ts # F13 undo-close: closed-tab record + LIFO push/pop/build; bulk closes as groups (pushClosedGroup, 10 groups / 50 records, planGroupReopen, reopenableCount); closedRecordFor + closingPortsFor, the one capture for close, bulk close and the reopenable count (I489) (pure)
│   ├── toggle-restore.ts        # I400: reopen chat panels after a Settings disable → enable — unload snapshot of open chat leaf ids (device-local storage), onUserEnable restore loop, per-leaf-id pending pairing taken on ChatView mount
│   ├── message-queue-logic.ts   # #82 queue-of-one pure decisions: queue/flush/Enter-action/broadcast-skip
│   ├── queue-orchestration-reducer.ts # #82 dispatch-owning single-slot reducer: (state,event)->{state,effects}; flush is raw-by-construction (closes Q4)
│   ├── quick-prompts-logic.ts   # Quick Prompts pure logic: parse/label/slug-id/folder-scope/{{selection}}-resolve + the browser-true 2×2 action decision (where × commitment: fire/queue/insert/disabled/new-tab + foreground) + tag matching + launcher helpers (capRestingChips / parseQuickPromptTrigger / stripQuickPromptTrigger / rankLauncherPrompts) + the URI fire (planUriFire; resolveUriPrompt, the I494 wait for the first prompt scan; runUriFire with its notices)
│   ├── picker-source-configs.ts # The three PickerSource configs (mention/slash/quick-prompt) that drive usePicker — all variance as pure, dependency-injected config (moved from utils/: it wires domain services, so it lives in the services layer; utils is a shared leaf)
│   ├── quick-prompts.ts         # QuickPromptLibrary (scan/watch/reconcile, first-scan wait) + VaultQuickPromptSource adapter (frontmatter from note text); re-exports resolveUriPrompt
│   ├── quick-prompt-chip-copy.ts # Chip menu Copy prompt / Copy link: clipboard write + notice, then return focus to the active composer (I234)
│   ├── update-checker.ts        # Agent version checking (npm)
│   ├── plugin-update-check.ts   # Plugin self-update check — once per load, shared by all tabs; result cached in data.json across loads
│   ├── net.ts                   # The ONLY module permitted outbound network I/O (fixed ALLOWED_HOSTS; egress tripwire enforces it)
│   ├── a2ui/                    # A2UI buttons-v0 trust boundary (agent-emitted interactive prompts)
│   │   ├── spec-snapshot.ts     # Frozen A2UI v1.0-candidate profile constants (version, catalog ids, component allowlist, limits)
│   │   ├── types.ts             # Fence candidate + validated-surface tagged unions (literal-only component model)
│   │   ├── fence-extractor.ts   # ```a2ui fence extraction from markdown; nesting-safe, streaming-aware (open fences stay inert)
│   │   ├── segmenter.ts         # Assistant-message segmentation (markdown | a2ui-surface) upstream of MarkdownRenderer; lossless (segments rebuild the text)
│   │   ├── action.ts            # v1.0 action envelope + sent user message + payload-derived display summary (label is decoration)
│   │   ├── surface-state.ts     # Pure resolvers: answered state from transcript (restore/replay); idle-only action enablement
│   │   ├── turn-store.ts        # I376: per-panel store for the tab's turn state (sending, queued, restoring, session state, held surface); only clickable surface hosts read it, so a turn edge doesn't re-render every bubble
│   │   ├── bubble-context.ts    # A2uiBubbleContext: the a2ui object every message bubble receives (answers, first/latest definition, onActivate); no turn state (I376)
│   │   ├── activate.ts          # Button-activation orchestration: refocus fires at DISPATCH time, not turn-end (A2UI-I01)
│   │   ├── capability.ts        # D9 ACP-init capability advertisement for the a2ui binding (a2uiClientCapabilities under namespaced _meta)
│   │   └── validator.ts         # Total no-throw envelope/profile/graph/limits validation (probe checks V02–V14)
│   ├── import/                   # Cross-plugin settings-import adapters
│   │   ├── ImportSource.ts       # ImportSource interface + preview types
│   │   ├── agentClientAdapter.ts # Reads agent-client data.json (presetAgents first, then legacy claude/codex/gemini; I495) → normalizeRawSettings → merge over current settings → slice
│   │   ├── agentClientShape.ts   # Every upstream Agent Client settings key: mapped (with target + probes), ignored (with reason) or legacy; read by the adapter and `npm run check:agent-client-import` (I495)
│   │   └── registry.ts           # createImportSources(deps) — available sources (agent-client)
│   └── __benchmarks__/          # Perf-gate (Gate B-v1) throughput benchmarks
│       ├── context-builder.bench.ts    # context-builder throughput benchmark
│       └── context-validator.bench.ts  # context-validator throughput benchmark
├── hooks/                       # React custom hooks (state + logic)
│   ├── useAgent.ts              # Facade: composes useAgentSession + useAgentMessages
│   ├── useHolderSignal.ts       # I433: tells the view registry a view's session holders may have changed, keyed on tab IDs + session signature (never on tab icon state)
│   ├── useLazySession.ts        # Typing-as-intent session lifecycle (debounce + queued send); a call-time canStart gate returns "blocked" under a first-run card; wakeNow starts the agent for an explicit intent such as Rename with AI on an asleep tab (I387) or Try starting <Target> anyway (explicit bypass)
│   ├── useFirstRunTabGate.ts    # First-run gates for one tab (design C § 6): useFirstRunTabGate (store subscription, setupNeeded, canStart, measured start), useFirstRunTabEffects (queued message back to a draft), useStoredFirstPrompt (a stored first prompt waits for its target's own ready answer)
│   ├── useWhatsNewHold.ts       # What's new hold for a chat view (design C § 7): held while the active tab's (or, at zero tabs, the default) built-in agent isn't found, until that tab's session reaches ready; a tab's start is forgotten when its agent changes
│   ├── useQueueOrchestration.ts # #82 React adapter over queueOrchestrationReducer: owns the pending slot, runs effects (acquire / flushDispatch=raw / clearComposer)
│   ├── useTabPersistence.ts     # Save/restore per-leaf tab state across restarts (incl. each tab's unread mark, I406, and a helper tab's spawnedBy mark, b4)
│   ├── useHelperIdRef.ts        # The helper a tab runs or ran; a restored helper tab starts as a detached one (Agent-Spawned Sessions b4 §9)
│   ├── useTabSessionState.ts    # Six-state per-tab session state machine
│   ├── useTabUnseen.ts          # Runtime half of Tab Attention States: feeds turn ends, sends and viewing events into nextTabUnseen; returns the tab's unseen flag for deriveTabState (seeded from initialUnseen); useUnseenPersistence — ChatView's live map of each tab's mark and the debounced save trigger (I406)
│   ├── useWorkingHelperCount.ts # I496: working helpers on the tab's Kiro process (AcpClient.countWorkingHelpers, re-read on onHelperRowsChange) for deriveTabState's helpersWorking state
│   ├── useWorkingIndicatorPhase.ts # Working face: the indicator phase (idle / working / exit-happy / exit-close) and the one exit timer; captures each eye layer's current look at turn end so the exit starts from it
│   ├── useRestoredMessages.ts   # Replay transcript for restored tabs with no live session
│   ├── forkSessionFlow.ts       # prepareForkAcquisition — before a fork: initialize a stopped agent and read fork support from the running process (a reload restarts first, I251)
│   ├── loadExistingSessionFlow.ts # Kept-id reconnect: reconnectExistingSession initializes a stopped agent, then resume → load (restored and released tabs, I209)
│   ├── reloadSessionFlow.ts     # Pure soft-reload orchestration (resume same session / fresh fallback)
│   ├── useDebouncedSessionSave.ts # Debounced session persistence (messages + context notes)
│   ├── useOwnedNotifications.ts # Returns notify(): posts a panel's system notifications through the registry (fresh tag each) and marks them for removal when the tab closes (I52 rounds 8–9)
│   ├── useEagerInitialize.ts    # Decision #10 eager initialize, gated by decideProcessHold — fires at most once per panel, when the tab may hold a process (I208)
│   ├── useSessionRetirement.ts  # I259 retirement owner: snapshot() (decideUnsentDiscard over live getters), discard, retire (delete a never-sent session, then I210 close/respawn); idleReleaseDiscardSteps (a kept id is never deleted)
│   ├── useChatHelperTray.ts     # I501: the tray's mount decision (deriveHelperTrayMount), memoized chat roots and rows source; ChatHelperTray calls it
│   ├── useIdleRelease.ts        # Idle release (I209): one timer per panel on decideProcessHold; release sequence (flush → released → kill, wait for tree exit), reconnect gate, apply-after-reconnect for pickers
│   ├── useContextNotes.ts       # Crystallized context-note state per chat (add/remove/seen)
│   ├── useContextVaultEvents.ts # Vault rename/delete sync for crystallized context notes
│   ├── useSelectionTracker.ts   # Editor selection capture for the context strip
│   ├── useAgentSession.ts       # Session lifecycle, config options, optimistic updates
│   ├── useKeptKiroEngine.ts     # Tab persistence's Kiro engine for the tab's session id: the launched engine of a live session, none for a non-Kiro agent (D2, I250)
│   ├── useAgentMessages.ts      # Message state, streaming (RAF batch), permissions; owns turn timing (livePromptId, last-update clock, permission wait, turn-end write at every end owner); PR 3: per-call last-output map (only updates acp/ flags as output) and the sync getLiveTurnClock() the ticker reads
│   ├── useSuggestions.ts        # Thin source wiring: runs usePicker per source (mention/slash/quick-prompt), adapts to the mentions/commands/quickPrompts contract + the Tier-2 activePicker (Unified Picker Control Tier 3)
│   ├── usePicker.ts             # One generic suggestion-picker state machine driven by a PickerSource: items/selection/open, clamp-vs-wrap nav, async/sync fetch, dismiss guard (Unified Picker Control Tier 3)
│   ├── useSessionHistory.ts     # Session list/load/resume/fork
│   ├── useSessionSearch.ts      # Session search state: query debounce + lazy content index
│   ├── useChatActions.ts        # Business callbacks (send, newChat, export, restart, etc.)
│   ├── useHistoryModal.ts       # Session history modal lifecycle
│   ├── useLandingHistoryModal.ts # View-level Local-only session-history modal opener for the zero-tab landing (no ChatPanel host); restore/fork route through openSessionInTab
│   ├── useOpenChatBridge.ts     # One stable per-panel chat-link bridge over the live tabs and id maps (latest-value refs), registered through view.setOpenChat (Chat ID D12)
│   ├── useComposerFocusReturn.ts # Return focus to composer after in-panel state changes (guarded by composer-cluster focus)
│   ├── useA2uiWiring.ts         # Per-panel A2UI wiring: detached-send port, transcript-derived answers/definitions, the bubble context (identity changes only when a surface is defined or answered), and the A2UI turn store it publishes in a layout effect (I376)
│   ├── useSettings.ts           # Settings subscription (useSyncExternalStore)
│   ├── useRecentlyClosedTabs.ts # F13 undo-close: per-leaf in-memory recently-closed stack
│   ├── useMessageQueue.ts       # #82 queue-of-one: runtime-only next-message slot (auto-sends on turn end)
│   ├── useQuickPrompts.ts       # Quick Prompts: live list + guarded runQuickPrompt (fire/insert/queue via the pure engine)
│   ├── useLinkOriginTab.ts      # Per-tab state for an obsidian://agent-console-opened tab: suppress the active-note pill + "Opened by link" banner visibility
│   └── useTabManager.ts         # Per-tab session orchestration (state, focus, lifecycle)
├── ui/                          # React components
│   ├── ChatContext.ts           # React Context (plugin, acpClient, vaultService, settingsService)
│   ├── ContextStrip.tsx         # Context-note strip (crystallized pills + type-to-add)
│   ├── LossyFallbackNotice.tsx  # Notice when a restored tab continues from transcript only
│   ├── LinkOriginBanner.tsx     # One-line "Opened by link · Agent · Mode" banner for a tab whose agent/mode a link chose
│   ├── CarriedOverPreview.tsx   # Read-only carried-over conversation block (agent switch)
│   ├── ConfirmSessionIntentModal.ts # Confirm-before-clearing modal (switch / new-chat / hard-reload)
│   ├── ConfirmHelperCloseModal.ts # Agent-Spawned Sessions §7: "‹N› helper sessions are still working" confirm for closing a parent tab (view-owned)
│   ├── CorruptionRecoveryModal.ts # Corrupt persisted-state recovery modal
│   ├── ConfirmCloseModal.ts     # Confirm-before-closing-panel modal (focused Cmd+W with 2+ tabs)
│   ├── ConfirmBulkCloseModal.ts # Confirm before Close others / Close to the right closes 2+ chats (view-owned; reopenable count hint)
│   ├── ConfirmResetModal.ts     # Confirm-before-resetting the Obsidian system prompt (only when typed text would be lost)
│   ├── ConfirmTrashChatsModal.ts # Confirm before moving chats/chat files to the trash (lowering Max saved chats, Clean up unused chat files) – I202
│   ├── branding.ts              # Agent Console SVG mark + cross-surface branding; FACE_GEOMETRY shared with the working face
│   ├── WorkingFace.tsx          # Working face: the Agent Console icon as the working indicator (static head + six eye layers, animated in styles.css with opacity/transform only)
│   ├── ChatPanel.tsx            # Orchestrator: calls hooks, workspace events, rendering
│   ├── ChatView.tsx             # Sidebar view (ItemView wrapper)
│   ├── chat-view-type.ts        # I157: namespaced "agent-console-chat-view" view-type constant (avoids collision with upstream Agent Client)
│   ├── TabBar.tsx               # Tab bar UI for parallel agent sessions (drag-reorder, +button, status icons)
│   ├── HelperBanner.tsx         # Banner above a helper tab's messages: "Started by ‹parent›" (a button while the parent tab is open), the shared-folder line and the agent's reported status
│   ├── HelperTray.tsx           # Agent-Spawned Sessions b3 §12: the Helpers list above the composer of every chat tab except a helper's own (header counts, collapse, one row per helper with state, ref-written time, Stop and Review)
│   ├── ChatHelperTray.tsx       # I501: the tray as ChatPanel renders it (useChatHelperTray mount + source, Stop on the process that runs the tab) and runHelperReview (Review, with the joined-tab branch to the owner's tab)
│   ├── helper-link-ports.ts     # Agent-Spawned Sessions b3 delta-2: createHelperLinkPorts (stable tool-call-row ports), createHelperTitleRule (the title rule over saved records for the sender name and approval line), useHelperTitle (per-row useSyncExternalStore, re-renders only on that helper's title change); useSessionHeld (I433: whether a tab holds a session, re-read on the registry's subscribeHolders signal)
│   ├── kiro-ask-hint-context.ts # I544 P3: KiroAskHintContext, the memoized tab facts (Kiro launch, default agent) a Kiro approval card reads
│   ├── helper-open.ts           # b3 §2 and Claude Code sub-agent tabs §6: runLiveHelperOpen, shared by Session History, the Helpers list and message-row links
│   ├── TabRail.tsx              # Vertical tab rail (Tab display: Vertical): status-icon keys, piano-key flyouts, resize handle; owns the rail width state ([[Agent Console Vertical Tab Rail]])
│   ├── TabsLayout.tsx           # One-root, fixed-slot layout for strip or rail + useTabDisplay (primitive subscription) so a display switch never remounts a panel; optional `notice` slot above the panels
│   ├── WhatsNewCard.tsx         # "What's new" card shown once per chat view after an update (I300) + useWhatsNewNotice (stable element, called above ChatView's zero-tab early return); memoized, three primitive subscriptions
│   ├── tab-state-icon.tsx       # stateIcon / stateIconClass / stateLabel / TabStateIcon (decorative mode) and HelperMark (the helper-tab mark) shared by strip, tab list and rail
│   ├── tab-menus.ts             # Tab context menu, shared by TabBar and TabRail ('Close below' on the rail)
│   ├── composer-context-menu.ts # The composer's right-click menu (Obsidian Menu, built like Obsidian's editor menu): Look up, Cut, Copy, Paste, Paste as plain text, Paste and send
│   ├── TabListModal.ts          # Searchable tab list: the chevron panel (SuggestModal anchored under ˅, search, sort Menu, last-activity times, row ✕ and Shift+Delete close) + createTabSnapshotSource (saved records read once per open) – [[Agent Console Type to Filter Tab List]]
│   ├── useTabListPanel.ts       # Opens ChatView's tab list panel, pushes the live tab list into it, routes close/choose through the latest handlers (ref-backed, T12)
│   ├── keyboard-focus.ts        # isKeyboardFocus (:focus-visible) — rail flyouts open on keyboard focus only
│   ├── tab-rename.ts            # commitTabRename — save step of the tab rename flow: duplicate check → label → single-writer persist → rename-tab focus contract (TS-I09)
│   ├── TabErrorBoundary.tsx     # Per-tab React error boundary with Retry
│   ├── ZeroTabLanding.tsx       # Zero-tab landing screen shown when every tab is closed and the default agent is usable (the first-run card takes its place otherwise)
│   ├── FirstRunCard.tsx         # First-run card (design C): useFirstRunFacts (store subscription + probe start at zero tabs), useFirstRunCard (resolver input via buildFirstRunCardInput, card-local view state, clicks to the plugin store), FirstRunCardView (real buttons, aria-live body)
│   ├── ChatHeader.tsx           # Header (sidebar chat view)
│   ├── MessageList.tsx          # Message list (native browser scroll; inactive tabs render a placeholder, so no bubbles mount while hidden) + JumpToReplyStartAnchor (sticky zero-height wrapper, IntersectionObserver visibility, up chevron) and the "Jump to start of latest reply" command listener; Chat Timestamps PR 3: TurnStatusLine (Waiting on you, or the ticker's title + facts) and toolRunState for tool bubbles
│   ├── A2uiSurfaceHost.tsx      # Agent-emitted buttons-v0 surface host: validate-at-edge, native buttons, resolver-gated enablement, inert fallback
│   ├── MessageBubble.tsx        # Single message rendering (content dispatch, copy button, prompt and gap stamps, hover-row time)
│   ├── turn-activity-context.ts # Chat Timestamps PR 3: React binding for the turn-activity store (context, useTurnActivitySlice string selectors, useTurnActivityTicker: 1 s while the tab's turn runs and the tab is visible); a permission change kicks an immediate tick
│   ├── a2ui-turn-context.ts     # I376: React binding for the A2UI turn store (context + useA2uiTurnSlice selector); the default store outside a provider refuses every click
│   ├── TimeStamp.tsx            # Chat Timestamps: memoized stamp leaf (prompt/end/gap/hover-row times, static aria-label + data-stamp-label), delegated hover ages (useStampHoverAges), day-store registration per view (useDayStoreRegistration); formatStampRange (a tool row's start-to-end label)
│   ├── ToolCallBlock.tsx        # Tool call + diff display (word-level highlighting); Chat Timestamps PR 3: row time (duration, RunningToolTime leaf, Stopped / Open at turn end) and its start/end in the row label, refreshed through a date-form day-store selector
│   ├── ToolResultContent.tsx    # Tool-result content blocks (text, image, audio, links, embedded resources) in an expanded tool call; image MIME allowlist (no SVG), memoized data: URIs, no fetch (I459 C3)
│   ├── TerminalBlock.tsx        # Terminal output polling
│   ├── InputArea.tsx            # Textarea, attachments, mentions, history
│   ├── composer-focus-tracker.ts # Pure composer-cluster focus reducer + classifier (focus-return guardrail)
│   ├── InputToolbar.tsx         # Config/mode/model selectors, usage, send button
│   ├── SuggestionPopup.tsx      # Unified suggestion picker: one PickerItem render path for mention / slash / quick-prompt (! trigger) + pinned instruction footer
│   ├── PermissionBanner.tsx     # Permission request buttons
│   ├── McpAuthBanner.tsx        # Inline re-auth affordance under auth-failed tool calls
│   ├── McpAuthModal.ts          # "Re-authenticate MCP servers" picker + confirm-gated reconnect modal
│   ├── McpFailureNotice.tsx     # Kiro V3: in-chat list of MCP servers that didn't connect
│   ├── KiroUpdateTip.tsx        # I302: "update Kiro CLI to get V3" tip on a Default tab that fell back to V2 (old kiro-cli); one-flag subscription
│   ├── ErrorBanner.tsx          # Error/notification overlay
│   ├── SessionHistoryModal.tsx  # Session history modal (Local/Agent source toggle, per-row agent badge, search, confirm delete, migration empty-state, disconnected-Agent sync affordance)
│   ├── session-intent-confirm.ts # SEAM (Track 1↔2): shared confirm/carry-over modal interface — Track 2 owns the component, Track 1 defines the contract
│   ├── ChangeDirectoryModal.ts  # Per-tab cwd change modal (sets working dir for agent process)
│   ├── ChooseQuickPromptFolderModal.ts # First-creation folder prompt: pick where quick prompts live (Slice 6)
│   ├── ImportSettingsModal.ts  # Cross-plugin settings-import preview + apply dialog
│   ├── AgentPickerModal.ts      # FuzzySuggestModal agent picker for "New chat with agent…"
│   ├── QuickPromptBar.tsx       # Ephemeral contextual quick-prompt chips row above the composer
│   ├── quick-prompt-bridge.ts   # createQuickPromptBridge factory: composer/queue/selection state + fire/queue/insert/new-tab effects for the engine (fireOrQueue returns focus to the composer, QP-I20)
│   ├── RenamePromptModal.ts    # Rename a quick prompt's pill label (chip context menu → Rename)
│   ├── SettingsTab.ts           # Plugin settings UI
│   ├── SharedLinksButton.tsx    # Header shared-links indicator (count badge + grouped New/Earlier popover)
│   ├── view-host.ts             # IChatViewHost interface
│   ├── use-auto-scroll-pin.ts   # Auto-scroll-to-bottom hook (pin state + native scroll + ResizeObserver/wheel/touch)
│   ├── use-pill-open-scope.ts   # Active-tab + focus-gated keymap scope to open focused context pills on Enter combos (I156; focus gate I161)
│   ├── use-auto-scroll-pin.types.ts  # PinState, params, result types for useAutoScrollPin
│   └── shared/
│       ├── IconButton.tsx       # Icon button + Lucide icon wrapper
│       ├── MarkdownRenderer.tsx # Obsidian markdown rendering
│       ├── AttachmentStrip.tsx  # Attachment preview strip; remove × names the file, is aria-disabled while queued (I319), and owns focus after a remove (next ×, previous ×, then composer)
│       ├── AttachButton.tsx     # The composer's paperclip: native clickable-icon button, aria-disabled (not disabled) when queued/full so the reason stays reachable; tooltip opens left
│       ├── ComposerRail.tsx     # Composer rail: column beside the text area, above Send, for message actions (attach; voice input later); max two buttons; renders nothing when empty
│       └── useTooltip.ts        # attachTooltip / tooltipRef / useTooltip — the ONE sanctioned way to attach a tooltip; wraps Obsidian setTooltip (whose mechanism IS aria-label), composes visible label + reason via deriveTooltipText so the accessible name keeps the visible text (WCAG 2.5.3), and clears a stale tooltip; restoreStaticTooltip puts a static label back after a hover (Chat Timestamps). The DOM `title` attribute is an ESLint error (I199)
├── resolvers/                   # Pure decision functions (derive*/decide*) — no React/Obsidian/SDK imports; exhaustive switches (resolver-zone.test.ts)
│   ├── a2ui-dispatch.ts            # deriveA2uiTabDispatch — pure tab-level resolver for what activating an interactive-surface control does (sendNow / acquireAndSend / refuse+reason); read by BOTH the surface renderer (via deriveSurfaceActionAffordance) and SessionDispatchPort so an enabled button always has a dispatchable port; gates on intent, not connection state (A2UI-I08)
│   ├── a2ui-surface-refusal.ts     # deriveSurfaceScopedRefusal — answered / pending / superseded / streaming, checked before any tab state; shared by deriveSurfaceActionAffordance and A2uiSurfaceHost (which skips subscribing to turn state when it refuses) (I376)
│   ├── ai-title-apply.ts           # decideAiTitleApply — F15: apply an AI title only if the user didn't rename meanwhile; suffix on collision
│   ├── ai-rename-affordance.ts     # deriveAiRenameAffordance — I210: Rename with AI is disabled when the agent can't close the side session (known from the running process or the launch-keyed cache, I387); `hidden` in an attached helper tab
│   ├── ai-rename-notice.ts         # decideAiRenameNotice — I387: apply the title, show one notice, or stay silent (tab closed during the wake, superseded wake)
│   ├── rail-renaming-mark.ts       # deriveRailRenamingMark — I387: where a rail key shows a running Rename with AI (beside the name, or a corner badge on the icons-only rail; the state icon always stays)
│   ├── ai-rename-start.ts          # decideAiRenameStart — I387: a Rename with AI click asks now, wakes the tab first (through useLazySession.wakeNow), or reports no-content / unsupported; no lifecycle input
│   ├── helper-tab.ts               # Agent-Spawned Sessions: engine titles, the helper parent and sender labels, the attachment-epoch guard (decideEpochStop, makeEpochGuard), rowForkBlocked, hasSentUserMessage
│   ├── helper-tray.ts              # Agent-Spawned Sessions b3 §12: deriveHelperTitle (one title rule: a user rename, engine title, record title, short ID), deriveHelperRow, deriveTrayHeader, visibleTrayRows, decideHelperReview, APPROVAL_SHOW_DELAY_MS and nextHelperRowChangeAt (I497: the time an engine approval comes due) — pure tray decisions from registry facts; b3 delta-3: deriveEarlierHelpers (the chat's saved helpers the process doesn't run) and selectHelperStatusList (§14); I501: deriveHelperTrayMount, chatRootIds, selectChatHelperRows (rows by owning chat), decideJoinedHelperReview
│   ├── permission-command.ts       # I546 D2: decidePermissionCommand (approve/reject commands answer the one waiting request, or point at the oldest and ask to choose when several wait)
│   ├── read-only-tab.ts            # Claude Code sub-agent tabs §4: deriveReadOnlyTab (hint and Stop for a tab that takes no messages)
│   ├── mirror-seed.ts              # Claude Code sub-agent tabs §2: decideMirrorContinuation (a continued sub-agent's tab saves nothing)
│   ├── intent-confirm.ts           # decideIntentConfirm — Agent-Spawned Sessions §7: merge the helper line into New chat, agent switch and hard reload confirms, or a "stop-helpers" confirm of its own (soft reload, New chat in directory)
│   ├── turn-prompt.ts              # isTurnPrompt, hasConversation, findTurnStampCarriers — the engine-started turn's anchor row counts as a turn prompt (§11)
│   ├── bulk-close-targets.ts       # deriveBulkCloseTargets (tab ids frozen at click), deriveBulkClosePlan (confirm-time positions + kept-neighbor anchors), deriveBulkCloseCopy (modal body/hint keys)
│   ├── group-reopen-activation.ts  # decideGroupReopenActivation — active tab after a group reopen (one → it; 2+ → keep active, else lowest position)
│   ├── closes-sessions.ts          # resolveClosesSessions — I387: can the launch this tab would use close a side session (running process, else agentCapabilityCache by next launch key, else unknown)
│   ├── agent-picker-options.ts     # deriveAgentPickerOptions — pure landing agent-picker resolver (detection-gated, default-first, shown only on a real choice)
│   ├── attach-intake.ts            # deriveAttachIntake — may the composer take files now (hidden / open / locked while queued / full); one decision for the attach button, drop, file paste and remove × (I319); returns the tooltip halves
│   ├── auto-allow.ts               # I544 P5 one global Auto-allow (globalAutoAllow) for Kiro CLI, OpenCode and custom agents: agentHasOwnPermissionMode (built-in Claude Code, Codex, Gemini CLI, Antigravity have their own Mode), isAutoAllowOn (read by the permission manager through plugin.isAutoAllowOn), deriveAutoAllowChipState (composer chip), autoAllowPatch (sets the switch and mirrors it into each agent's autoAllowPermissions for 2.6.0), globalAutoAllowFromAgentFlags (recompute when a 2.6.0 save drops the key), carryOverLegacyAutoAllow (D4: the 2.5.x global toggle carried over once per device). Per-request answer: acp/permission-handler.ts autoAllowAnswer
│   ├── agent-switch.ts             # Switch a lazy tab's agent so the first message connects to the switched agent; decideSessionIntent's `retire` closes or respawns the old session on New chat and on an agent switch (I210, I470); respawns when the client still holds a loading or failed session (`clientHoldsSession`)
│   ├── composer-affordances.ts     # deriveComposerAffordances — pure composer send-target + control-composition resolver (surface × composer-caps × hasQuickPrompts → sendMode/quickPromptFire/context/showAttachments (images inline)/showAttachButton/showConfigSelectors); connection-state-independent (does NOT read lazyState); shared by the landing + in-tab composer so they can't drift; layers with deriveSendAffordance (enablement) — no overlap
│   ├── composer-focus.ts           # Focus composer textarea + caret at end (restored-draft mount, TP-I03); send→refocus timing seam (I173)
│   ├── deriveTabLabel.ts           # Derive tab label from session / first message
│   ├── conversation-empty-state.ts # deriveConversationEmptyState — the tab's empty conversation copy (restoring > session gone > lazy state; I40, I249, I282) + shouldShowRecoverableHistory (I72 banner, hidden once gone)
│   ├── first-run-card.ts           # resolveFirstRunCard — the first-run card (design C): one step per facts × target × setup entry × view, rows 2 > 6a > 3 > 3′ > 6b > 4 > 5; settlePending (a probe older than the setup's epoch never settles it); install command and first-run priority
│   ├── mention-attachments.ts      # decideMentionAttachments — which referenced notes attach on a send: one budget for pills and inlining, pinned refs free, auto-default slot reserved
│   ├── detached-send.ts            # heldSendMessage / flushSendOptions — button (A2UI) sends stay detached when held, so they attach no notes and keep the composer draft
│   ├── system-prompt-delivery.ts   # How a session bind leaves the briefing: systemPromptDelivered / needsInPromptInstruction, and the text a reconnect offers (I459)
│   ├── first-message.ts            # isFirstMessageOfSession — a send is a first message only on an empty transcript of a session that does not already exist (restored/forked tabs never are; I241)
│   ├── image-intake-notice.ts      # deriveImageIntakeNotice — which notice when an image arrives before image support is known (paste vs attach wording; "agent didn't start" on error)
│   ├── header-agent.ts             # deriveHeaderAgent / deriveHeaderModelName / deriveConfirmedModelDiffers / deriveHeaderEngine — which agent, model and engine the header names; reads modes via session-modes (I207)
│   ├── header-segments.ts          # deriveHeaderSegments — everything ChatPanel hands the chat header (title, grey extras, tooltip lines) from the tab and its session; the Kiro signal is session.kiroCli + HeaderSegments type
│   ├── header-extras.ts            # deriveHeaderExtras — the grey text after the chat title: the agent only when the composer doesn't name it and the title isn't the default name, the model only without a model picker (or when the agent ran a different model); the agent-didn't-load warning always
│   ├── composer-pickers.ts         # deriveComposerPickers — which pickers the composer shows (config options supersede legacy; read by both the composer toolbar and the header) + matchesOptionKind (mode / model / thought_level option match)
│   ├── composer-menu.ts            # deriveComposerMenuState — the composer right-click menu's enabled states (Cut/Copy need a selection, edits need an unlocked composer) + the macOS Look up text
│   ├── paste-and-send.ts           # Paste and send: decidePasteAndSend (setup / locked / insert), insertAtSelection, PastePoint + pastePointForPress / pasteRange (where the text lands after a contextual click)
│   ├── notification-cleanup.ts     # decideNotificationCleanup — what a notification cleanup pass does: defer until an app-wide quiet minute since the latest posting, else remove superseded/orphaned entries and evict FIFO overflow; clampDelay + parseSharedTimestamp (I52 round 9)
│   ├── notify-row.ts               # I422 folded helper results: deriveNotifyExcerpt (one-line excerpt + whether there's more), findFoldedAnchors (an engine-turn anchor right after a notify row folds into it), resolveSessionToken + createSessionNameResolver (session IDs in code spans → helper names); isPassThroughRow + findStreamingMessageIndex (I429: rows from other sessions an open text block continues past, and the message the reply streams into)
│   ├── notify-gate.ts              # shouldNotifySystem — pure resolver: should an OS notification fire for a backgrounded panel; gates on the flush signal, not an instantaneous focus read (I168)
│   ├── process-hold.ts             # decideProcessHold — pure resolver: may this tab hold an agent process now (active / busy / warm → hold; idle 1 h with a live session → release; no session: fresh / fork → hold, background restored → defer). Shared owner for eager init (I208) and idle release (I209)
│   ├── prompt-target.ts            # resolvePromptTarget — where a quick prompt lands: a different agent or mode than the tab → new tab set up that way, else in place; agent/mode matched by id or display name
│   ├── reopen-join.ts              # I420 part 1: pickSessionKeeper (which process keeps a closed chat's woken turn: open turn first, then latest arrival) and decideReopenJoin (does a reopen join it: restore only, no holder anywhere, no stale helper record)
│   ├── resolveInitialAgentId.ts    # Pure: agent a fresh (non-restored) tab opens on — Default agent when restore-tabs is off (TP-I05)
│   ├── queued-banner-actions.ts    # Pure resolver for the queued-banner buttons (deriveQueuedBannerActions → Send now / Edit / Delete / Cancel)
│   ├── reply-start-target.ts       # deriveReplyStartTarget — where the latest turn's final response starts (last assistant message with text, walking back past trailing tool calls; else the turn's first assistant row; else none) + deriveJumpButtonVisible (idle, not acquiring, observed above the top edge for this target) + hasNonEmptyText (shared with MessageBubble's data-reply-text-start); read by the up chevron and the "Jump to start of latest reply" command
│   ├── send-affordance.ts          # Pure send-enablement resolver (deriveSendAffordance → canSend/buttonDisabled/reason) + isSessionLive; single source for ChatPanel/InputArea/InputToolbar/MessageList/broadcast
│   ├── session-engine.ts           # D2: parseSessionEngine (the one validator for a stored Kiro engine, on write/read/harness), resolveStoredSessionEngine (session record > tab > unknown), decideEngineRestore (V3 chat on V2 → start fresh without sending its id; else load). Read by reconnectExistingSession and soft reload
│   ├── session-modes.ts            # readSessionModes (config option or legacy modes; shared by header + prompt targeting), lookupByIdOrName, resolveModeRequest (one-shot first-session mode)
│   ├── kiro-ask-hint.ts            # I544: KIRO_DEFAULT_MODE_IDS, deriveKiroAskHintTab (Kiro launch engine, bundled default agent)
│   ├── history-launch-key.ts       # historyLaunchKey({ liveLaunchKey, sessionState, nextLaunchKey }) → live | unkeyed | next | none — which launch Session history reads capabilities and server rows for (I270)
│   ├── history-capabilities.ts     # resolveHistoryCapabilities(live, cached) → { kind: live | cached | unknown, capabilities } — what the history view gates on before a tab connects (I260)
│   ├── unsent-discard.ts           # decideUnsentDiscard — pure resolver: does retiring this tab delete its agent session (created here with session/new, never sent to, nothing on screen, no record, agent advertises delete; I259)
│   ├── gemini-arg-notices.ts       # I538 deriveGeminiArgNotices — when Gemini's last Mode pick replaces --yolo / -y / --approval-mode in Arguments, or a YOLO / Auto Edit pick applies with no flag (restoreLegacyConfig switches the new chat); shown under built-in Gemini's Arguments
│   ├── kiro-arg-notices.ts         # I531 deriveKiroArgNotices — which Kiro Arguments flags the last composer pick replaces (--model / --agent / --effort) and which V3 ignores (--trust-all-tools / --trust-tools), from prepareKiroV3Launch's own reading; shown under Arguments for built-in Kiro and custom kiro-cli agents
│   ├── kiro-update-tip.ts          # deriveKiroUpdateTip — show the update tip only on a V2-fallback tab that hasn't dismissed it (I302)
│   ├── own-process-exit.ts         # decideOwnExitStep — a tab's own agent process ended on its own: retiredDetach (closed tab / unload), ignore (an acquisition owns it), or detach (row, released with the kept id; I478)
│   ├── reload-path.ts              # decideReloadPath — soft reload: busy (acquisition in flight), reload (session bound; I229 resume), or connect (no bound session: restart, then the first-send acquisition; I251)
│   ├── keep-session-id.ts          # decideKeepSessionId — whether a tab losing its live session keeps the id for its next connect (messages on screen, or a held kept id); idle release (I237) and a failed bound reload (I318)
│   ├── load-replay.ts              # decideLoadReplay — did a successful session/load replay the conversation (loaded) or come back empty (Kiro V3 answers an unknown id with an empty session; I264)
│   ├── toggle-restore.ts           # I400: open-chat-panels record parse/merge (never carries closed panels; retry ids only from the restore) + planToggleRestore (saved, valid, worth-restoring, not already open)
│   ├── restore-failure.ts          # decideRestoreFailure — after a kept id fails to load: fallback with the transcript (local record or transcript on screen, or engine change; I246), gone (agent rejected or emptily loaded a row with nothing local; I282), or connect-failed (agent never answered)
│   ├── chat-id-mentions.ts         # findChatIdMentions (saved Kiro V3 chats a prompt names by chat ID or chat link), readSendRefusalTarget + deriveSendTargetHint (what a refused send_message target was) (I512)
│   ├── chat-target.ts              # deriveChatTarget (open-tab / unmounted-tab / history / missing, by chat ID only) + savedTabChatId, findPanelTabForChat, usableChatId, planHistoryOpen, copyLinkResult (Chat ID) + tabBoundSessionId, findSessionHolderTab (the tab's bound agent session and the session's holder tab, I432)
│   ├── settings-import-offer.ts    # mayOfferSettingsImport — gate for the first-run settings-import offer; an upgrading install never sees it (I306)
│   ├── import-agent-merge.ts       # I495 import merge: sourceSetFields (fields a source set vs defaults), mergeImportedAgent, mergeImportedCustomAgents (by id, built-in ids skipped), resolveImportedDefaultAgentId (source → current → first available; I498 consoleDefaultId: before setup, the source's own default only lands over an untouched current); I498 carryImportedPreference, keepCurrentKeyLink
│   ├── import-key-status.ts        # I498 import preview key label (importKeyStatusLabelKey) and countsAsRelink
│   ├── session-history-view.ts     # Pure session-history gating resolver (deriveSessionHistoryView(caps, isAgentReady, hasLocalData, source, knowledge) → listSource/agentPill (available | unsupported | unknown, I260)/restore/fork/banner/folderFilterDefault); toggle-driven source defaults to Local for every agent; gates on data+intent, not connection (supersedes I09/I41 + filter facet)
│   ├── session-retention.ts        # I202 saved-chat retention: selectEvictions(sessions, cap, tabIds) → least recently updated first, never a tab's record; selectUnusedSessionFiles (cleanup command, 24h guard); parseMaxSavedSessions (25|50|100|250|500|null=unlimited, default 100); formatSize
│   ├── session-title.ts            # Pure session-title resolver (I224/I227): resolveSessionTitle(local > agent > none, drops placeholder agent titles), overlayLocalTitles (Agent-view rows, live + cached, by session id), deriveRestoreTabLabel (restored/forked tab label); deriveSessionRecordTitle reads it too
│   ├── stamp-age.ts                # deriveStampAge — a stamp's hover age in minutes/hours/calendar days/weeks/months/years; never a date (Chat Timestamps)
│   ├── stamp-date-scope.ts         # deriveStampDateScope — today / thisYear / otherYear for a stamp, from the day store's DST-safe bounds (Decision 7)
│   ├── tab-search.ts               # Searchable tab list core: buildTabSearchCandidates, rankTabSearch (field tier → score → tab order), sortTabList (six sorts, status groups), formatShortAgo, clipMatchValue, record index (record id then session id), lastActivityOf (lastTurnAt → updatedAt), deriveTabListAnchor / decideAnchorWait
│   ├── tab-unseen.ts               # nextTabUnseen / isBeingViewed — the tab's unseen-result flag: a turn ending while the tab isn't viewed marks finished or stopped early; viewing or sending clears it; a cancel never marks. persistUnseen / readPersistedUnseen / unseenSignature / pickUnseenSeed / buildRestoredUnseenByTabId — the saved form of the mark, its restore edge and the save signature (I406)
│   ├── working-indicator.ts        # decideIndicatorTransition — which exit the working face plays when sending stops: happy on endTurn/unknown, close on any other ending, hide under reduced motion
│   ├── tab-keyboard-nav.ts         # deriveTabKeyTarget — pure resolver for Left/Right/Home/End focus movement across the tab strip (WAI-ARIA tabs, manual activation; TS-I08); `orientation: "vertical"` uses Up/Down for the tab rail
│   ├── whats-new.ts                # releaseCore / deriveWhatsNewHighlights / releaseNotesUrl / nextLastSeenVersion — which "What's new" highlights show after an update (I300)
│   ├── tab-rail-width.ts           # resolveRailWidth / maxNamedWidth / nextRailWidthFromKey / toggleRailWidth — vertical tab rail snap, clamp, keyboard steps and toggle
│   ├── tab-rail-hover.ts           # nextRailHover — total piano-key flyout state machine with declarative timer effects + shouldShowFlyout
│   ├── tab-rail-scroll.ts          # deriveRailScrollTop — keeps the active rail key in view, scrolling only the key list
│   ├── tab-label-width.ts          # deriveActiveTabLabelMax — pure resolver for the active tab's label max-width so the whole active tab stays visible in the strip
│   ├── tab-scroll.ts               # deriveTabScrollLeft — pure resolver for the horizontal scrollLeft that keeps the active tab in view on tab-change and strip resize (TS-I07)
│   ├── tab-state.ts                # deriveTabState — pure tab-icon-state resolver (lifecycle × isSending × hasActivePermission → ready/busy/permission/error/disconnected); gates busy on intent, not a connect-edge, so a lazy first-send or mid-turn permission can't strand the icon (I172); I496: a live tab whose own turn is over but whose helpers still work (workingHelpers > 0) shows helpersWorking; I510: that outranks the finished tick (doneUnseen), but not stoppedUnseen or failed
│   ├── tooltip-text.ts             # deriveTooltipText — pure tooltip-text resolver ({visibleLabel, reason, separator} → tagged union text/none); owns the label-in-name composition and models "clear the stale tooltip" as a real outcome. Separator is an input because punctuation is localized (I199)
│   ├── turn-end-stamp.ts           # deriveTurnEndStamp — what a prompt's turn-end stamp says (done/stopped with duration, failed, or none when unknown)
│   ├── turn-activity.ts            # Chat Timestamps PR 3: deriveTurnActivity / deriveLiveTurnActivity (the live line's and running tool rows' facts, no stall guesses) and deriveToolRowTime (finished duration, Stopped / Open at turn end)
│   └── update-check-decision.ts    # decideUpdateCheck — pure resolver: reuse the saved GitHub update result (6 h), back off after a failure (1 h), or fetch; owns the PluginUpdateCache shape
├── utils/                       # Shared utilities (pure functions)
│   ├── platform.ts              # Shell, WSL, Windows env, command building
│   ├── close-confirm.ts         # Pure shouldConfirmClose predicate for the multi-tab close gate; requestBulkClose gate for bulk closes
│   ├── chat-scope-parent.ts     # Pure resolver: parent chat-UI pushed scopes to the view scope so Cmd+W reaches the close guard (I155)
│   ├── focus-scoped-push.ts     # Push a chat-UI keymap scope onto the global keymap only while the panel is focused; pop on blur so Cmd+W can't leak to the close guard from other leaves (I161)
│   ├── activeNoteGrabToggle.ts  # Grab/ungrab active note in context strip (hotkey)
│   ├── provisional-context.ts   # Provisional auto-default context pill (crystallize-on-send)
│   ├── image-paste.ts           # classifyImagePaste — pure image-paste decision (connecting vs unsupported; separates unknown from false)
│   ├── tab-label.ts             # Pure tab-label helpers: truncateLabel + suffixOnCollision (re-exported by useTabManager)
│   ├── titleMarker.ts           # F03: parse/strip <title>…</title> from the head of the first reply (parseLeadingTitle + TitleHeadBuffer)
│   ├── system-instructions.ts   # First-message system-instruction constants + sentinels (injected by message-sender; stripped by deriveTabLabel)
│   ├── injected-blocks.ts       # Primitives that take one complete injected block off the head of replayed user text (I222; each builder exports its own stripper)
│   ├── host-context-briefing.ts # Compose the Obsidian host-context briefing (per-block selection + cwd-in-vault gate) injected on first message; folds in the system-instruction hints
│   ├── obsidian-system-prompt.ts # Pure composer of the Obsidian system-prompt briefing (host identity / rendering / cwd / vault-collab / buttons / helper-sessions / language blocks) injected on first message
│   ├── toolCallSummary.ts       # One-row tool-call summary derivation; countLines counts tool-result blocks (cached per block) so the badge equals the rendered lines
│   ├── resource-link.ts         # resolveResourceLink / openResourceLink — a tool result's resource_link: vault path → note, http(s) → browser, else text (I459 C3)
│   ├── toolCallDiff.ts          # Pure unified-diff computation shared by ToolCallBlock + the line-count badge
│   ├── args.ts                  # Forgiving Arguments-field parse/format (shell-tokenize spaces+newlines, round-trip quoting) — I162
│   ├── paths.ts                 # Path resolution, file:// URI; buildAgentSearchPath / withSearchPath / readEnvPath — the PATH the spawn builds, shared by the spawn, the installer and detection; resolveCommandPath(command, { searchPath, nodeDir })
│   ├── error-utils.ts           # ACP error conversion
│   ├── mention-parser.ts        # Note references, both `@[[note]]` and bare `[[note]]`: picker trigger detection (line-bounded), no-padding replacement, findNoteReferences (outside code), resolveNoteReference (empty source path, .md only)
│   ├── picker-sources.ts        # Pure projections of mentions / slash / quick-prompts into the unified PickerItem model + per-source footer instructions (Unified Picker Control)
│   ├── slash-command-logic.ts   # Pure / trigger detection (start-of-line only) + command filtering (Unified Picker Control Tier 3)
│   ├── link-leaf.ts             # Resolve click modifiers → Obsidian leaf/pane (Keymap.isModEvent) for internal links
│   ├── quick-prompt-gesture.ts  # Map a click/keypress → the Quick Prompts 2×2 gesture (openElsewhere/foreground/insert) via Keymap.isModEvent + shift/alt
│   ├── quick-prompt-uri.ts      # obsidian://agent-console links: parse params (tagged union) with the CRC and stray-key check (cut-short), strip invisible chars, rate limit + duplicate drop + repeat-key release, quote outside text, build a prompt's base link
│   ├── crc32.ts                 # CRC-32 over UTF-8 (what Python's zlib.crc32 computes), as eight hex digits — the `crc` check on quick-prompt links
│   ├── chat-uri.ts              # obsidian://agent-console-chat links: build/parse, encode vault + id, escape the link title, checkChatLinkRateLimit (2 s only, D14), releaseChatLinkRepeat
│   ├── session-record-key.ts    # findSessionRecord + SessionRecordKey (moved from services/session-record so resolvers can use it; re-exported there); findChatRecordForSessionId (I501)
│   ├── link-extract.ts          # Derive per-tab shared-link set from messages (Shared Links Bubble) + new/old classification
│   ├── notification-content.ts  # buildCompletionNotificationContent — pure turn-end notification title/body (tab label in title); the registry assigns the tag
│   ├── notification-click.ts    # Pure orchestrator for a completion-notification click (reveal owning leaf/window + switch to producing tab); I52 recurrence
│   ├── update-flush-scheduler.ts # createUpdateFlushScheduler — visibility-immune session-update flush (rAF stalls in backgrounded windows) (I168)
│   ├── time-fields.ts           # Chat Timestamps: gap-stamp threshold + the load-edge validator for the epoch-ms time fields (a value it can't trust becomes null = unknown)
│   ├── time-format.ts           # Chat Timestamps: cached Intl clock formatters keyed by zone (explicit timeZone, safe fallback), computeDayBounds, formatStampTime, formatStampAge, formatDuration, formatShortAge (the live line's and rows' `10s ago`)
│   ├── menu-registry.ts         # Tracks open Menu popups; closes them on plugin unload (reload-safety); showMenuAtEvent / showMenuBelowElement positioning
│   ├── mcp-auth-affordance.ts   # Pure resolver: auth-failed tool call → inline re-auth affordance decision
│   ├── command-palette.ts       # Pure start-a-chat + context-gating decisions (computeStartChat, isChatCommandAvailable)
│   ├── tab-agent-invariant.ts   # Pure fail-loud invariant: a tab's live session agent == its selected agent
│   ├── restored-tab-content.ts  # resolveSeededMessages/ContextNotes — single resolver for a tab's seeded transcript+notes (restore | fork | startup-restore)
│   ├── file-mention.ts          # Pure `[@name](file://…)` pattern + isFileMentionTitle (I242), shared by acp/claude-code-replay and resolvers/session-title
│   ├── format-session-title.ts  # Pure display-formatter for session-history titles (renders markdown links/wikilinks to readable text, collapses whitespace; no truncation — CSS owns width); used by SessionHistoryModal, carries into HistoryRow
│   ├── folder-picker.ts         # Shared Electron native folder picker (modal + settings Browse)
│   ├── label-by-heading.ts      # labelInputByHeading: name a modal input after its on-screen title via aria-labelledby, not aria-label (Obsidian tooltip) (I468)
│   ├── edit-roles.ts            # Electron edit actions for the composer menu: runEditRole (the window's own webContents cut/copy/paste/pasteAndMatchStyle/Look up) + readSystemClipboardText
│   ├── file-path.ts             # getFilePathForFile — the disk path behind a dropped/pasted/picked File (Electron webUtils); the composer's one host seam, mocked in tests
│   ├── agent-launch-key.ts      # agentLaunchKey({ command, kiroEngine }) — the launch identity that keys the persisted capability cache (I260; never the agent id)
│   ├── working-directory.ts     # Resolve/validate the default working directory for new chats
│   ├── agent-expansion.ts       # Per-session expand/collapse state for settings agent sections
│   ├── settings-layout.ts       # Pure settings-pane layout resolvers (deriveImportPlacement(hasCompletedSetup) → top-matter | advanced; D5)
│   ├── preserve-scroll.ts        # redrawPreservingScroll — rebuild a settings sub-page without losing its scroll (I215)
│   ├── textarea-autosize.ts     # decideTextareaResize/clampTextareaHeight — pure composer auto-resize (avoids scroll-pin jump, I-S13)
│   └── logger.ts                # Debug-mode logger
├── whats-new/                   # "What's new" card data and command (I300)
│   ├── highlights.ts            # Highlights registry (data only) + FIRST_TRACKED
│   ├── forced-store.ts          # In-memory "show it anyway" flag for the command, shaped for useSyncExternalStore
│   └── show-whats-new.ts        # "Show what's new" command: force the card on, or open the release notes when nothing applies
├── __test_stubs__/              # Test-only Obsidian/jsdom shims (not shipped)
│   ├── obsidian.ts              # Obsidian module stub for vitest
│   ├── message-list-plugin.ts   # Shared plugin stub for MessageList suites: a small real workspace event bus (on / offref / trigger) + idle MCP auth manager
│   └── vitest.setup.ts          # jsdom setup: activeDocument/activeWindow + Node.instanceOf (cross-window) + HTMLElement.setCssProps shims + no-op IntersectionObserver
├── plugin.ts                    # Obsidian plugin lifecycle, settings persistence
└── main.ts                      # Entry point
```

## Data Flow

### ACP Event Flow (single path)
```
Agent Process → ACP SDK → AcpHandler (sessionId filter) → listeners broadcast
  → useAgentSession (session-level: commands, mode, config, usage, error)
  → useAgentMessages (message-level: text chunks, tool calls, plan)
  → useAgent (facade, 1 onSessionUpdate subscription)
```

All events flow through a single `onSessionUpdate` channel. No special paths for permissions or errors.

### Permission Flow
```
Agent requestPermission → PermissionManager.request() → onSessionUpdate (tool_call)
User clicks approve/reject → PermissionManager.respond() → onSessionUpdate (tool_call_update)
```

## Key Components

### ChatPanel (`ui/ChatPanel.tsx`)
Central orchestrator component.
- **Hook Composition**: Calls useAgent, useSuggestions, useSessionHistory, useChatActions, useHistoryModal, useSettings
- **Workspace Events**: Handles hotkeys via ref pattern (stable event registration)
- **Callback Registration**: IChatViewContainer callbacks via refs
- **Rendering**: Renders ChatHeader, MessageList, InputArea directly

ChatPanel does NOT route session updates — that's handled internally by useAgent.

### ChatView (`ui/ChatView.tsx`)
Thin wrapper that:
- Create services (AcpClient, VaultService) in lifecycle methods
- Provide ChatContext (plugin, acpClient, vaultService, settingsService)
- Render `<ChatPanel />`
- Implement IChatViewContainer for broadcast commands

### Hooks (`hooks/`)

**useAgent** (facade): Comp훈oses useAgentSession + useAgentMessages
- Single `onSessionUpdate` subscription
- Unified `handleSessionUpdate` dispatches to both sub-hooks
- Return is `useMemo`-wrapped for referential stability

**useAgentSession**: Session lifecycle + config
- `createSession()`: Build config, inject API keys, initialize + newSession
- `setConfigOption()`: Optimistic update + rollback on error
- `setMode()` / `setModel()`: Legacy API (deprecated, still used by many agents)
- Session-level update handler (commands, mode, config, usage, process_error)
- Uses `sessionRef` pattern to stabilize callback deps

**useAgentMessages**: Messaging + streaming + permissions
- `sendMessage()`: Prepare (auto-mention, path conversion) → send via AcpClient
- RAF batching: streaming updates accumulated per-frame via `requestAnimationFrame`
- Tool call index: `Map<string, number>` for O(1) upsert
- `ignoreUpdatesRef`: suppresses history replay during session/load
- Permission: `activePermission` (useMemo derivation), approve/reject callbacks

**useSuggestions**: @mention + /command (unified)
- Mention detection, note searching, dropdown interaction
- Slash command filtering and selection
- Auto-mention toggle coordination (slash commands disable auto-mention)
- Return is `useMemo`-wrapped (mentions + commands objects)

**useChatActions**: Business callbacks
- handleSendMessage, handleNewChat, handleExportChat, handleRestartAgent, etc.
- Uses individual method deps (not whole agent object) for stability
- Owns restoredMessage and agentUpdateNotification state

**useSessionHistory**: Session persistence
- `restoreSession()`: Load/resume with local message fallback
- `forkSession()`: Create new branch from existing session
- 5-minute cache with invalidation
- Return is `useMemo`-wrapped

**useHistoryModal**: Modal lifecycle
- Lazy modal creation, props synchronization
- Session operation callbacks (restore, fork, delete)

### ACP Client (`acp/acp-client.ts`) + ACP Handler (`acp/acp-handler.ts`)

**AcpClient** — UI-facing API and process lifecycle:
- spawn() with login shell, JSON-RPC via ndJsonStream
- initialize() → newSession() → sendPrompt() → cancel() → disconnect()
- Session management: listSessions, loadSession, resumeSession, forkSession
- `requestSideTitle` (F15): throwaway side session on the existing connection — never touches `currentSessionId`; the handler's side-session tap intercepts its updates before the sessionId filter (no tab listeners, no update count) and auto-denies its permissions; `session/close` when advertised
- Owns PermissionManager, TerminalManager, AcpHandler
- `currentSessionId` set before `await` in loadSession/resumeSession to prevent replay filtering
- Single exit point: `onSessionUpdate` (multiple listeners via Set)

**AcpHandler** — SDK event receiver:
- sessionUpdate: converts ACP types → domain types → broadcast to listeners
- sessionId filter: only emits updates matching `currentSessionId`
- requestPermission → PermissionManager
- Terminal operations → TerminalManager

### Services (`services/`)

**VaultService**: Vault access + file index + fuzzy search + CM6 selection tracking
**SettingsService**: Reactive settings store (observer pattern for useSyncExternalStore). Session storage delegated to SessionStorage.
**SessionStorage**: Session metadata CRUD (in plugin settings) + message file I/O (sessions/*.json)
**settings-normalizer**: Validation helpers (str, bool, num, enumVal, obj, strRecord, xyPoint) + toAgentConfig + parseChatFontSize + DEFAULT_SETTINGS + normalizeRawSettings (the single raw→typed settings mapping, shared by loadSettings and the import adapter)
**import/**: Cross-plugin settings migration. ImportSource interface + agentClientAdapter (reads the upstream agent-client data.json — `presetAgents[presetId]` since Agent Client 0.12, legacy `claude`/`codex`/`gemini` before — reuses normalizeRawSettings, writes only what the source set over the current settings, ports API keys by reference or migrates legacy plaintext) + agentClientShape (the upstream key map) + registry (createImportSources). `npm run check:agent-client-import` (tools/agent-client-import/) checks the key map and adapter against real upstream saves and the latest upstream release.
**session-helpers**: Pure functions — buildAgentConfigWithApiKey, findAgentSettings, getAvailableAgents
**agent-detection**: Pure functions — detectAvailableAgents (parallel command probes via injected resolver, with the spawn's search path per agent), the first-run fact probes, pickDefaultAgentId / chooseFirstRunDefault (priority-ordered first-run default). The probes run inside the first-run facts store (first-run-store), which owns the caches and the detection epoch; plugin.detectAgents() delegates to it, so onboarding, the landing picker and the first-run card share one probe per epoch.
**session-state**: Pure functions — applyLegacyValue, tryRestoreConfigOption, restoreLegacyConfig
**message-state**: Pure functions — applySingleUpdate, applyUpsertToolCall, mergeToolCallContent, findActivePermission, selectOption
**message-sender**: Pure functions — preparePrompt (embedded context vs XML text, shared helpers), sendPreparedPrompt (auth retry)

## Types

### SessionUpdate (`types/session.ts`)
Union type for all session update events from the agent:

```typescript
type SessionUpdate =
  | AgentMessageChunk        // Text chunk from agent's response
  | AgentThoughtChunk        // Text chunk from agent's reasoning
  | UserMessageChunk         // Text chunk from user message (session/load)
  | ToolCall                 // New tool call event
  | ToolCallUpdate           // Update to existing tool call
  | Plan                     // Agent's task plan
  | AvailableCommandsUpdate  // Slash commands changed
  | CurrentModeUpdate        // Mode changed
  | SessionInfoUpdate        // Session metadata changed
  | UsageUpdate              // Context window usage
  | ConfigOptionUpdate       // Config options changed
  | ProcessErrorUpdate       // Process-level error (spawn failure, command not found)
  | ModelUpdate              // Model changed
  | EngineTurnEffectUpdate   // Kiro V3: a turn the engine started or ended (Agent-Spawned Sessions §3)
  | SessionNotificationUpdate; // Kiro V3: a message another session sent this one (§4)
```

### Key Interfaces

```typescript
// services/vault-service.ts
interface IVaultAccess {
  readNote(path: string): Promise<string>;
  searchNotes(query: string): Promise<NoteMetadata[]>;
  getActiveNote(): Promise<NoteMetadata | null>;
  listNotes(): Promise<NoteMetadata[]>;
}

// services/settings-service.ts
interface ISettingsAccess {
  getSnapshot(): AgentClientPluginSettings;
  updateSettings(updates: Partial<AgentClientPluginSettings>): Promise<void>;
  subscribe(listener: () => void): () => void;
  // Session storage methods (delegated to SessionStorage internally)
  saveSession(info: SavedSessionInfo): Promise<void>;
  getSavedSessions(agentId?: string, cwd?: string): SavedSessionInfo[];
  deleteSession(sessionId: string): Promise<void>;
  saveSessionMessages(sessionId: string, agentId: string, messages: ChatMessage[]): Promise<void>;
  loadSessionMessages(sessionId: string): Promise<ChatMessage[] | null>;
  deleteSessionMessages(sessionId: string): Promise<void>;
}
```

## Development Rules

### Architecture
1. **useAgent as facade**: Composes useAgentSession + useAgentMessages. ChatPanel calls useAgent, not sub-hooks directly.
2. **Services have zero React imports**: Pure functions and classes in `services/`. No useState, useCallback, React.Dispatch, etc.
3. **ACP isolation**: All `@agentclientprotocol/sdk` imports confined to `acp/`. AcpClient is UI-facing, AcpHandler is SDK-facing.
4. **Types have zero deps**: No `obsidian`, no SDK, no React in `types/`
5. **Single event channel**: All agent events (messages, session updates, permissions, errors) flow through `onSessionUpdate`. No special callback paths. The two connection-scoped exceptions are the MCP auth channel (`types/mcp-auth.ts`) and `onHelperEvent` (a helper session linked to this connection, Agent-Spawned Sessions).
6. **Context for services**: plugin, acpClient, vaultService, settingsService via ChatContext
7. **Decision functions live in `resolvers/`**: a new `derive*`/`decide*` goes in `src/resolvers/` — that zone bans React/Obsidian/SDK imports and requires strictly exhaustive switches with no `default`. Writing one outside it fails `src/__tests__/resolver-zone.test.ts` unless grandfathered there with a reason.

### Performance Patterns
1. **useMemo for return stability**: useAgent, useSuggestions, useSessionHistory wrap return objects in useMemo to prevent cascading re-renders
2. **sessionRef pattern**: useAgentSession stores session in useRef for callback access without adding session to deps
3. **Individual method deps**: useChatActions uses `agent.sendMessage` not `agent` as deps — prevents callback recreation when unrelated state changes
4. **Workspace event refs**: ChatPanel stores event handler callbacks in refs, keeping useEffect deps minimal
5. **RAF batching**: useAgentMessages batches streaming updates per animation frame (~60fps) instead of per-chunk
6. **React.memo**: MessageBubble, ToolCallBlock, TerminalBlock wrapped for skip-render optimization
7. **Native scroll, inactive placeholder**: MessageList uses native browser scroll and renders an empty placeholder for inactive tabs, so hidden tabs mount no bubbles. Bubbles don't use `content-visibility: auto`: it suppresses ResizeObserver fires for off-screen growth, which the bottom pin depends on. Auto-scroll-to-bottom and the reading position live in `useAutoScrollPin` (modeled on `use-stick-to-bottom`). While a tab is scrolled up, the hook sets `data-scroll-anchoring` on the scroller and native CSS scroll anchoring holds the reading position through reflows; while pinned, anchoring stays off so it can't fight the bottom pin. Any per-message element rendered below a message's content (copy actions, a timestamp, a footer) must be added to the `overflow-anchor: none` exclusions in `styles.css`, or streaming text above it scrolls a scrolled-up reader along with the reply
8. **O(1) tool call index**: Map<string, number> for tool call upsert without linear scan

### Obsidian Plugin Review (CRITICAL)
1. No innerHTML/outerHTML - use createEl/createDiv/createSpan
2. NO detach leaves in onunload (antipattern)
3. Styles in CSS only - no JS style manipulation
4. Use Platform interface - not process.platform
5. Minimize `any` - use proper types

### Accessibility — keyboard-first (enforced)

Every interactive element must be operable by keyboard alone. This is a design principle, not just a lint checkbox — the keyboard is a first-class input device in Agent Console (alongside "mirror the browser").

`eslint-plugin-jsx-a11y` enforces this on all `**/*.tsx` files (added in #92). Four rules, all errors — a PR that adds interactive UI fails CI if it trips them:

- `jsx-a11y/click-events-have-key-events` — an `onClick` needs a matching `onKeyDown`/`onKeyUp`/`onKeyPress`.
- `jsx-a11y/no-static-element-interactions` — a non-interactive element (`<div>`, `<span>`) with a handler needs a `role`.
- `jsx-a11y/no-noninteractive-element-interactions` — same for elements with a non-interactive ARIA role.
- `jsx-a11y/interactive-supports-focus` — an element with an interaction handler must be focusable (`tabIndex`).

Satisfy them (preferred -> fallback):

1. Use a native `<button>`/`<a>`/`<input>` — keyboard activation and focus are free.
2. If a `<div>`/`<span>` must be the control, add `role="button"` (or the right role), `tabIndex={0}`, and an `onKeyDown` firing the same action on Enter/Space.
3. Keep a visible `:focus-visible` indicator — never suppress it without an equivalent cue.

Scope: `.tsx` (React components) only. Node tooling under `tools/` and non-component `.ts` are out of scope.

### Cross-platform (macOS, Windows, Linux) — enforced

Agent Console runs on all three desktop platforms. Shared code must not bake in macOS assumptions.

- **Modifier/key hints** — route every user-facing key label through `MOD_KEY` / `ALT_KEY` / `SHIFT_KEY` / `ENTER_KEY` / `modCombo` in `utils/platform.ts`. On macOS these render the glyphs (⌘ ⌥ ⇧ ↵); on Windows/Linux they render `Ctrl` / `Alt` / `Shift` / `Enter`. NEVER hardcode a Mac glyph in a string — a CI ESLint rule (`no-restricted-syntax`, added with I134) fails the build on `⌘`/`⌥`/`⇧`/`⌃` in any `src/` string literal except `platform.ts` (the single source) and tests. This mirrors the gesture *behavior*, which already routes through Obsidian's `Keymap.isModEvent` / `Mod` (Ctrl on non-Mac).
- **Paths / shells / env** — use `utils/platform.ts` (`prepareShellCommand`, WSL wrappers, Windows registry PATH); never `process.platform` or hardcoded `/bin/zsh`-style assumptions.
- **Copy** — no macOS-only menu paths or examples in user-facing text.

### Naming Conventions
- Types: `kebab-case.ts` in `types/`
- ACP: `kebab-case.ts` in `acp/`
- Services: `kebab-case.ts` in `services/`
- Hooks: `use*.ts` in `hooks/`
- Components: `PascalCase.tsx` in `ui/`
- Utils: `kebab-case.ts` in `utils/`

### Code Patterns
1. React hooks for state management
2. useCallback/useMemo for performance (see Performance Patterns above)
3. useRef for cleanup function access and stale closure prevention
4. Error handling: try-catch async ops
5. Logging: Logger class (respects debugMode). Avoid excessive per-keystroke logging.
6. **Upsert pattern**: Use `setMessages` functional updates to avoid race conditions with tool_call updates
7. **Ref pattern for callbacks**: IChatViewContainer and workspace event handlers use refs for latest values
8. **Context value stability**: ChatContext value created once (service instances), wrapped in useMemo
9. **Stable empty arrays**: Use module-level constants (e.g., `EMPTY_COMMANDS`) instead of inline `[]` in hook args

## Common Tasks

### Add New Feature Hook
1. Create `hooks/use[Feature].ts`
2. Define state with useState/useReducer
3. Export functions and state
4. Call the hook in `ui/ChatPanel.tsx`
5. Pass state/callbacks to child components as props
6. Wrap return object in `useMemo` if passed as dependency to other hooks

### Add Agent Type
1. Add settings type in `types/agent.ts`
2. Add config and defaults in `plugin.ts`
3. Add API key injection in `services/session-helpers.ts`
4. Update `ui/SettingsTab.ts` for configuration UI

### Modify Message Types
1. Update `ChatMessage`/`MessageContent` in `types/chat.ts`. `Role` has `user`, `assistant` and `system` (rows the plugin writes, §11); a reader that finds a turn's prompt uses `isTurnPrompt` (`resolvers/turn-prompt.ts`), not `role === "user"`
2. If adding new session update type:
   - Add to `SessionUpdate` union in `types/session.ts`
   - Handle in `hooks/useAgentMessages.ts` (for message-level) or `hooks/useAgentSession.ts` (for session-level)
3. Update `acp/acp-handler.ts` `sessionUpdate()` to emit the new type
4. Update `ui/MessageBubble.tsx` `ContentBlock` to render new type

### Add New Session Update Type
1. Define interface in `types/session.ts`
2. Add to `SessionUpdate` union type
3. Handle in `hooks/useAgentSession.ts` `handleSessionUpdate()` (for session-level)
4. Or handle via `applySingleUpdate()` in `services/message-state.ts` (for message-level)
5. No routing needed in ChatPanel — useAgent handles dispatch internally

### Debug
1. Settings → Developer Settings → Debug Mode ON
2. Open DevTools (Cmd+Option+I / Ctrl+Shift+I)
3. Filter logs: `[AcpClient]`, `[AcpHandler]`, `[PermissionManager]`, `[VaultService]`

## ACP Protocol

**Communication**: JSON-RPC 2.0 over stdin/stdout

**Methods**: initialize, newSession, authenticate, prompt, cancel, setSessionConfigOption
**Notifications**: session/update (agent_message_chunk, agent_thought_chunk, user_message_chunk, tool_call, tool_call_update, plan, available_commands_update, current_mode_update, session_info_update, usage_update, config_option_update)
**Requests**: requestPermission
**Session Management** (unstable): session/list, session/load, session/resume, session/fork

**Agents**:
- Claude Code: `@agentclientprotocol/claude-agent-acp` (ANTHROPIC_API_KEY)
- Codex: `@agentclientprotocol/codex-acp` (OPENAI_API_KEY)
- Gemini CLI: `@google/gemini-cli` (GEMINI_API_KEY)
- Kiro CLI: `kiro-cli acp` (built-in ACP; Kiro account sign-in, no API key)
- OpenCode: `opencode acp` (built-in ACP; model backend configured in OpenCode, e.g. local ollama; no API key)
- Antigravity CLI: `agy acp` (built-in ACP; Google sign-in through `agy`, optional GEMINI_API_KEY from secret storage)
- Custom: Any ACP-compatible agent

## Keeping This File Current

This file is the source of truth for the codebase architecture and conventions. It should stay in sync with the code. Update it when:

- A new file is added to `src/` that introduces a concept (new hook, service, layer, UI component)
- An architectural rule changes (new constraint, new pattern, new layer boundary)
- A new agent type is supported
- A new ACP protocol method or session-update type is handled
- A common task is added or changes substantially

The release workflow prompts a review of this file before each version bump. If you're an AI assistant about to ship a release, scan the diff between the last tag and `main` and update the relevant sections here before bumping the version.

If you're touching `src/` and your change introduces or changes any of the above, also propose an update to this file in the same PR. Reviewers should reject PRs that add new architectural concepts without updating AGENTS.md.

---

**Last Updated**: November 2026 | **Architecture**: useAgent facade + sub-hooks + tab layer + context-note lifecycle + jsx-a11y keyboard-accessibility lint | **Version**: 2.5.0
