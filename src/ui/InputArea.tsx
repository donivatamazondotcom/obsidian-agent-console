import * as React from "react";
const { useRef, useState, useEffect, useLayoutEffect, useCallback, useMemo } =
	React;
import { Notice, Platform, setIcon } from "obsidian";

import type AgentClientPlugin from "../plugin";
import type { IChatViewHost } from "./view-host";
import type { NoteMetadata } from "../services/vault-service";
import type {
	SlashCommand,
	SessionModeState,
	SessionModelState,
	SessionUsage,
	SessionConfigOption,
} from "../types/session";
import type { AttachedFile, ChatMessage } from "../types/chat";
import type { UseSuggestionsReturn } from "../hooks/useSuggestions";
import {
	noteToPickerItem,
	slashCommandToPickerItem,
	quickPromptToPickerItem,
	mentionInstructions,
	slashInstructions,
	quickPromptInstructions,
} from "../utils/picker-sources";
import type { ActivePicker } from "../types/picker";
import { SuggestionPopup } from "./SuggestionPopup";
import { QuickPromptBar } from "./QuickPromptBar";
import {
	quickPromptGestureFromEvent,
	isQuickPromptScopeCombo,
} from "../utils/quick-prompt-gesture";
import type { QuickPrompt } from "../types/quick-prompt";
import type { QuickPromptGesture } from "../services/quick-prompts-logic";
import { ErrorBanner } from "./ErrorBanner";
import { AttachmentStrip } from "./shared/AttachmentStrip";
import { AttachButton } from "./shared/AttachButton";
import { ComposerRail } from "./shared/ComposerRail";
import { deriveAttachIntake } from "../resolvers/attach-intake";
import { deriveImageIntakeNotice } from "../resolvers/image-intake-notice";
import { getFilePathForFile } from "../utils/file-path";
import { tooltipRef } from "./shared/useTooltip";
import { InputToolbar, type InputToolbarProps } from "./InputToolbar";
import { deriveSendAffordance } from "../resolvers/send-affordance";
import type { TabSessionState } from "../hooks/useTabSessionState";
import {
	focusComposerAtEnd,
	isActivationRefocusHeld,
} from "./composer-focus";
import { getLogger } from "../utils/logger";
import { pushScopeWhileFocused } from "../utils/focus-scoped-push";
import { deriveQueuedBannerActions } from "../resolvers/queued-banner-actions";
import { decideComposerEnterAction, buildComposerPlaceholder, buildQueuedBanner, isQueuedSendBlocked, isSteerGesture, type ComposerEnterAction } from "../services/message-queue-logic";
import {
	decidePasteAndSend,
	insertAtSelection,
	pasteRange,
	pastePointForPress,
	type PastePoint,
} from "../resolvers/paste-and-send";
import { deriveComposerMenuState } from "../resolvers/composer-menu";
import {
	createClipboardReader,
	runPasteAndSend,
} from "../services/paste-and-send";
import {
	readSystemClipboardText,
	runEditRole,
	type EditRole,
} from "../utils/edit-roles";
import { showComposerContextMenu } from "./composer-context-menu";
import { MOD_KEY, SHIFT_KEY, ENTER_KEY, modCombo } from "../utils/platform";
import type { ErrorInfo } from "../types/errors";
import type { AgentUpdateNotification } from "../services/update-checker";
import { useSettings } from "../hooks/useSettings";
import type { ComposerPickers } from "../resolvers/composer-pickers";
import { classifyImagePaste } from "../utils/image-paste";
import { t } from "../i18n";
import {
	clampTextareaHeight,
	decideTextareaResize,
	TEXTAREA_MIN_HEIGHT,
} from "../utils/textarea-autosize";

// ============================================================================
// Image Constants
// ============================================================================

/** Maximum image size in MB */
const MAX_IMAGE_SIZE_MB = 5;

/** Maximum image size in bytes */
const MAX_IMAGE_SIZE_BYTES = MAX_IMAGE_SIZE_MB * 1024 * 1024;

/** Maximum number of attachments per message (images + files combined) */
const MAX_ATTACHMENT_COUNT = 10;

/** Supported image MIME types (whitelist) */
const SUPPORTED_IMAGE_TYPES = [
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
] as const;

type SupportedImageType = (typeof SUPPORTED_IMAGE_TYPES)[number];

/**
 * Props for InputArea component
 */
// ============================================================================
// Input History Hook
// ============================================================================

/**
 * Hook for navigating through previous user messages with ArrowUp/ArrowDown.
 */
function useInputHistory(
	messages: ChatMessage[],
	onInputChange: (value: string) => void,
): {
	handleHistoryKeyDown: (
		e: React.KeyboardEvent,
		textareaEl: HTMLTextAreaElement | null,
	) => boolean;
	resetHistory: () => void;
} {
	const historyIndexRef = useRef(-1);
	const restoredTextRef = useRef<string | null>(null);

	const userMessages = useMemo(() => {
		return messages
			.filter((m) => m.role === "user")
			.map((m) => {
				const textContent = m.content.find(
					(c) => c.type === "text" || c.type === "text_with_context",
				);
				return textContent && "text" in textContent
					? textContent.text
					: "";
			})
			.filter((text) => text.trim() !== "");
	}, [messages]);

	const handleHistoryKeyDown = useCallback(
		(
			e: React.KeyboardEvent,
			textareaEl: HTMLTextAreaElement | null,
		): boolean => {
			if (!textareaEl) return false;
			if (e.nativeEvent.isComposing) return false;
			if (userMessages.length === 0) return false;

			// Exit history mode if user edited text or moved cursor
			if (historyIndexRef.current !== -1) {
				if (
					e.key === "ArrowLeft" ||
					e.key === "ArrowRight" ||
					(restoredTextRef.current !== null &&
						textareaEl.value !== restoredTextRef.current)
				) {
					historyIndexRef.current = -1;
					restoredTextRef.current = null;
					return false;
				}
			}

			if (e.key === "ArrowUp") {
				if (
					textareaEl.value.trim() !== "" &&
					historyIndexRef.current === -1
				)
					return false;

				e.preventDefault();

				const nextIndex = historyIndexRef.current + 1;
				if (nextIndex >= userMessages.length) {
					return true;
				}

				historyIndexRef.current = nextIndex;
				const messageText =
					userMessages[userMessages.length - 1 - nextIndex];
				restoredTextRef.current = messageText;
				onInputChange(messageText);

				window.setTimeout(() => {
					textareaEl.selectionStart = messageText.length;
					textareaEl.selectionEnd = messageText.length;
				}, 0);

				return true;
			}

			if (e.key === "ArrowDown") {
				const currentIndex = historyIndexRef.current;
				if (currentIndex === -1) return false;

				e.preventDefault();

				const nextIndex = currentIndex - 1;
				historyIndexRef.current = nextIndex;

				if (nextIndex === -1) {
					restoredTextRef.current = null;
					onInputChange("");
				} else {
					const messageText =
						userMessages[userMessages.length - 1 - nextIndex];
					restoredTextRef.current = messageText;
					onInputChange(messageText);

					window.setTimeout(() => {
						textareaEl.selectionStart = messageText.length;
						textareaEl.selectionEnd = messageText.length;
					}, 0);
				}

				return true;
			}

			return false;
		},
		[userMessages, onInputChange],
	);

	const resetHistory = useCallback(() => {
		historyIndexRef.current = -1;
		restoredTextRef.current = null;
	}, []);

	return { handleHistoryKeyDown, resetHistory };
}

// ============================================================================
// InputArea Component
// ============================================================================

export interface InputAreaProps {
	/** Whether a message is currently being sent */
	isSending: boolean;
	/** Whether the session is ready for user input */
	isSessionReady: boolean;
	/** Per-tab lazy session state (canonical readiness signal for send affordance) */
	lazyState: TabSessionState;
	/** I282: the agent no longer has this session (held-message banner copy). */
	sessionGone?: boolean;
	/** Whether a session is being restored (load/resume/fork) */
	isRestoringSession: boolean;
	/** A first-run card is visible: typing stays, sending doesn't (design C § 6). */
	setupNeeded?: boolean;
	/**
	 * [[Claude Code sub-agent tabs]] §4: a sub-agent tab. The textarea is
	 * disabled with this hint as its placeholder; `readOnlyStop` sets the
	 * square Stop while the sub-agent works.
	 */
	readOnlyHint?: string | null;
	readOnlyStop?: "active" | "disabled" | "none";
	/** Display name of the active agent */
	agentLabel: string;
	/** Available slash commands */
	availableCommands: SlashCommand[];
	/** Message to restore (e.g., after cancellation) */
	restoredMessage: string | null;
	/** Input suggestions (mentions + slash commands) */
	suggestions: UseSuggestionsReturn;
	/** Plugin instance */
	plugin: AgentClientPlugin;
	/** View instance for event registration */
	view: IChatViewHost;
	/** Composer textarea node, registered for focus-return after state changes. */
	composerElRef?: React.MutableRefObject<HTMLTextAreaElement | null>;
	/** Callback to send a message with optional attachments */
	onSendMessage: (
		content: string,
		attachments?: AttachedFile[],
	) => Promise<void>;
	/** Callback to stop the current generation */
	onStopGeneration: () => Promise<void>;
	/** Callback when restored message has been consumed */
	onRestoredMessageConsumed: () => void;
	// Queue Next Message (#82)
	/** Whether the agent is currently streaming a reply (queue affordance window). */
	isStreaming?: boolean;
	/** Whether a message is queued (locks the composer + shows the queued banner). */
	isQueued?: boolean;
	/**
	 * The queued message is a DETACHED action from an interactive surface, not
	 * composer text (A2UI-I08). Changes the banner copy and replaces
	 * Edit/Delete with a Cancel that never touches the composer.
	 */
	isQueuedAction?: boolean;
	/** Queue the composer's current content (Enter while streaming). */
	onQueueMessage?: (content: string, attachments?: AttachedFile[]) => void;
	/** Unlock the composer to edit the queued message (keeps the text). */
	onEditQueued?: () => void;
	/** Delete the queued message and empty the composer. */
	onDeleteQueued?: () => void;
	/** Send the queued message now: stop the live turn (if any), then send it. */
	onSendQueuedNow?: () => void;
	// Mid-Stream Steering (#81)
	/** Whether a steer (cancel-then-redirect) is in flight — shows a distinct banner. */
	isSteering?: boolean;
	/** Steer: cancel the live turn and send the composer text as the next prompt. */
	onSteerMessage?: (content: string, attachments?: AttachedFile[]) => void;
	/** Session mode state (available modes and current mode) */
	modes?: SessionModeState;
	/** Callback when mode is changed */
	onModeChange?: (modeId: string) => void;
	/** Session model state (available models and current model) - experimental */
	models?: SessionModelState;
	/** Callback when model is changed */
	onModelChange?: (modelId: string) => void;
	/** Session config options (supersedes modes/models when present) */
	configOptions?: SessionConfigOption[];
	/** Callback when a config option is changed */
	onConfigOptionChange?: (configId: string, value: string) => void;
	/**
	 * Which pickers the composer shows, from `deriveComposerPickers`. ChatPanel
	 * passes the same value to the chat header so the two agree. Optional: the
	 * toolbar derives it from its own props when absent (zero-tab landing).
	 */
	composerPickers?: ComposerPickers;
	/** I536: the Auto-allow chip's handlers; present only while it applies. */
	autoAllow?: InputToolbarProps["autoAllow"];
	/** Context window usage (shown as percentage indicator) */
	usage?: SessionUsage;
	/** Whether the agent supports image attachments */
	supportsImages?: boolean;
	/**
	 * Whether the agent's image capability is known yet. False during the
	 * fresh-tab init window before promptCapabilities resolves (I72).
	 */
	imageCapabilityKnown?: boolean;
	/** Current agent ID (used to clear images on agent switch) */
	agentId: string;
	// Controlled component props (for broadcast commands)
	/** Current input text value */
	inputValue: string;
	/** Callback when input text changes */
	onInputChange: (value: string) => void;
	/** Currently attached files (images and non-image files) */
	attachedFiles: AttachedFile[];
	/** Callback when attached files change */
	onAttachedFilesChange: (files: AttachedFile[]) => void;
	/** Error information to display as overlay */
	errorInfo: ErrorInfo | null;
	/** Callback to clear the error */
	onClearError: () => void;
	/** Agent update notification (version update or migration) */
	agentUpdateNotification: AgentUpdateNotification | null;
	/** Callback to dismiss the agent update notification */
	onClearAgentUpdate: () => void;
	/** Messages array for input history navigation */
	messages: ChatMessage[];
	/** Whether this tab is the currently active tab (focuses textarea on activation) */
	isActive?: boolean;
	/** Resting chip set (already matched to the active note) for the chips row. */
	quickPromptPrompts?: QuickPrompt[];
	/** Whether this tab holds a pending queued message (disables current-tab chips). */
	quickPromptHasPendingQueue?: boolean;
	/** Whether any quick prompts exist (drives the composer placeholder hint). */
	hasQuickPrompts?: boolean;
	/** Fire/insert a quick prompt from the composer ! trigger (engine 2×2). */
	onRunQuickPrompt?: (
		prompt: QuickPrompt,
		gesture: QuickPromptGesture,
		composerAfterStrip?: string,
	) => void;
	/** Create a new quick prompt from the ! create row (optionally from the composer draft). */
	onCreateQuickPrompt?: (opts: { query: string; body?: string }) => void;
	/** Bumps when the "Quick prompts: Search" command fires — focuses + inserts !. */
	quickPromptSearchSignal?: number;
	/**
	 * The composer is a LAUNCHER (zero-tab landing): Enter dispatches a NEW-tab
	 * launch, not a send into this (non-existent) session. Threaded from
	 * `deriveComposerAffordances({surface:"landing"}).sendMode === "launch"` by
	 * ZeroTabLanding. When true, `decideComposerEnterAction` must NOT route
	 * `!isSessionReady` to "queue" (no session to connect/flush) — Enter
	 * dispatches → onSendMessage → the landing launch. Defaults to false
	 * (in-tab composer). See I169.
	 */
	launches?: boolean;
	/**
	 * Offer the attach button. From `deriveComposerAffordances`
	 * (`showAttachButton`): false on the landing, true on a tab. Defaults to
	 * false so a surface that doesn't pass it never gets the button by
	 * accident. See [[Agent Console Attachment Button]].
	 */
	showAttachButton?: boolean;
	/**
	 * Attaching a file is intent, like a keystroke: start connecting the
	 * agent (`useLazySession.onAttachIntent`). Not called while a message is
	 * queued or after the agent failed to start.
	 */
	onAttachIntent?: () => void;
}

/**
 * Input component for the chat view.
 *
 * Handles:
 * - Text input with auto-resize
 * - Mention dropdown (@-mentions)
 * - Slash command dropdown (/-commands)
 * - Auto-mention badge
 * - Hint overlay for slash commands
 * - Send/stop button
 * - Keyboard navigation
 */
export function InputArea({
	isSending,
	isSessionReady,
	lazyState,
	sessionGone = false,
	isRestoringSession,
	setupNeeded = false,
	readOnlyHint = null,
	readOnlyStop = "none",
	agentLabel,
	availableCommands,
	restoredMessage,
	suggestions,
	plugin,
	view,
	composerElRef,
	onSendMessage,
	onStopGeneration,
	onRestoredMessageConsumed,
	isStreaming = false,
	isQueued = false,
	isQueuedAction = false,
	onQueueMessage,
	onEditQueued,
	onDeleteQueued,
	onSendQueuedNow,
	isSteering = false,
	onSteerMessage,
	modes,
	onModeChange,
	models,
	onModelChange,
	configOptions,
	onConfigOptionChange,
	composerPickers,
	autoAllow,
	usage,
	supportsImages = false,
	imageCapabilityKnown = false,
	agentId,
	// Controlled component props
	inputValue,
	onInputChange,
	attachedFiles,
	onAttachedFilesChange,
	// Error overlay props
	errorInfo,
	onClearError,
	// Agent update notification props
	agentUpdateNotification,
	onClearAgentUpdate,
	// Input history
	messages,
	isActive,
	quickPromptPrompts,
	quickPromptHasPendingQueue,
	hasQuickPrompts,
	onRunQuickPrompt,
	onCreateQuickPrompt,
	quickPromptSearchSignal,
	launches = false,
	showAttachButton = false,
	onAttachIntent,
}: InputAreaProps) {
	// I527: the read-only hint's id, so the composer button can name it as its
	// description. Called unconditionally (a hook); one id per mounted tab.
	// The span is aria-hidden: the textarea already reads the hint as its name,
	// and aria-describedby still resolves hidden content (accname 1.2).
	const readOnlyHintId = React.useId();
	const {
		mentions,
		commands: slashCommands,
		quickPrompts,
		activePicker: resolvedPicker,
	} = suggestions;
	const logger = getLogger();
	const settings = useSettings(plugin);
	const showEmojis = plugin.settings.displaySettings.showEmojis;

	// Unofficial Obsidian API (see src/types/obsidian-internals.d.ts)
	const obsidianSpellcheck =
		(plugin.app.vault.getConfig("spellcheck") as boolean | undefined) ?? true;

	// Local state (hint and command are still local - not needed for broadcast)
	const [hintText, setHintText] = useState<string | null>(null);
	const [commandText, setCommandText] = useState<string>("");
	const [isDraggingOver, setIsDraggingOver] = useState(false);

	const { handleHistoryKeyDown, resetHistory } = useInputHistory(
		messages,
		onInputChange,
	);

	// Refs
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	// Mirror the composer node out to the parent (ChatPanel) for focus-return
	// after in-panel state changes. See [[Composer Focus Return After State Change]].
	const setComposerNode = useCallback(
		(node: HTMLTextAreaElement | null) => {
			textareaRef.current = node;
			if (composerElRef) composerElRef.current = node;
		},
		[composerElRef],
	);
	const dragCounterRef = useRef(0);
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	// The current attachment list and queued state, for code that runs after
	// an await (image conversion) or twice in one tick. Synced from props on
	// every render (covers clears from outside: send, queued flush,
	// broadcast) and written synchronously wherever this component changes
	// the list, so two attaches that finish together both land.
	const attachedFilesRef = useRef(attachedFiles);
	attachedFilesRef.current = attachedFiles;
	const isQueuedRef = useRef(isQueued);
	isQueuedRef.current = isQueued;
	// Bumped when the agent changes; an attach that started before the switch
	// drops its late result instead of re-adding a file the switch cleared.
	const attachGenerationRef = useRef(0);
	const onAttachedFilesChangeRef = useRef(onAttachedFilesChange);
	onAttachedFilesChangeRef.current = onAttachedFilesChange;
	const lastAgentIdRef = useRef(agentId);

	// Clear attached files when the agent changes (not on mount, and not when
	// only the parent's callback identity changes).
	useEffect(() => {
		if (lastAgentIdRef.current === agentId) return;
		lastAgentIdRef.current = agentId;
		attachGenerationRef.current += 1;
		attachedFilesRef.current = [];
		onAttachedFilesChangeRef.current([]);
	}, [agentId]);

	// May the composer take files right now (I319)? One decision for the
	// attach button, drop, file paste and the remove buttons.
	const attachIntake = deriveAttachIntake({
		showAttachButton,
		isQueued,
		attachedCount: attachedFiles.length,
		maxCount: MAX_ATTACHMENT_COUNT,
	});

	/** Start connecting the agent — not while queued or after a failed start. */
	const fireAttachIntent = useCallback(() => {
		if (isQueuedRef.current || lazyState === "error") return;
		onAttachIntent?.();
	}, [lazyState, onAttachIntent]);

	/**
	 * Add multiple attachments at once with limit enforcement.
	 * Single state update avoids stale closure issues.
	 */
	const addAttachments = useCallback(
		(newFiles: AttachedFile[], startedAtGeneration?: number) => {
			if (newFiles.length === 0) return;
			// A result that outlived an agent switch is dropped (the switch
			// already cleared the strip).
			if (
				startedAtGeneration !== undefined &&
				startedAtGeneration !== attachGenerationRef.current
			) {
				return;
			}
			// A message got queued while this attach was converting: the
			// queued message won't carry it and the flush would delete it
			// (I319), so refuse it the same way a queued drop is refused.
			if (isQueuedRef.current) {
				new Notice(t("notices.attachWhileQueued"));
				return;
			}
			const current = attachedFilesRef.current;
			const remaining = MAX_ATTACHMENT_COUNT - current.length;
			if (remaining <= 0) {
				new Notice(
					t("notices.maxAttachments", { count: MAX_ATTACHMENT_COUNT }),
				);
				return;
			}
			const toAdd = newFiles.slice(0, remaining);
			if (toAdd.length < newFiles.length) {
				new Notice(
					t("notices.maxAttachments", { count: MAX_ATTACHMENT_COUNT }),
				);
			}
			const next = [...current, ...toAdd];
			attachedFilesRef.current = next;
			onAttachedFilesChange(next);
		},
		[onAttachedFilesChange],
	);

	/**
	 * Remove a file from the attached files list.
	 */
	const removeFile = useCallback(
		(id: string) => {
			// Queued: the queued message already holds its copy, so a removed
			// file would be sent anyway (I319). The strip's × is aria-disabled
			// then; this is the backstop. Focus after a remove is owned by
			// AttachmentStrip.
			if (isQueuedRef.current) return;
			const next = attachedFilesRef.current.filter((f) => f.id !== id);
			attachedFilesRef.current = next;
			onAttachedFilesChange(next);
		},
		[onAttachedFilesChange],
	);

	const focusComposer = useCallback(() => {
		textareaRef.current?.focus();
	}, []);

	/**
	 * Convert a File to Base64 string.
	 */
	const fileToBase64 = useCallback(async (file: File): Promise<string> => {
		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => {
				const result = reader.result as string;
				// Extract base64 part from "data:image/png;base64,..."
				const base64 = result.split(",")[1];
				resolve(base64);
			};
			reader.onerror = reject;
			reader.readAsDataURL(file);
		});
	}, []);

	/**
	 * Convert image files to Base64 AttachedFile objects.
	 * Returns the converted attachments without updating state.
	 */
	const convertImagesToAttachments = useCallback(
		async (files: File[]): Promise<AttachedFile[]> => {
			const result: AttachedFile[] = [];
			for (const file of files) {
				if (file.size > MAX_IMAGE_SIZE_BYTES) {
					new Notice(
						t("notices.imageTooLarge", { size: MAX_IMAGE_SIZE_MB }),
					);
					continue;
				}
				try {
					const base64 = await fileToBase64(file);
					result.push({
						id: crypto.randomUUID(),
						kind: "image",
						data: base64,
						mimeType: file.type,
					});
				} catch (error) {
					getLogger().error("Failed to convert image:", error);
					new Notice(t("notices.imageAttachFailed"));
				}
			}
			return result;
		},
		[fileToBase64],
	);

	/**
	 * Convert files to resource_link AttachedFile objects.
	 * Returns the converted attachments without updating state.
	 */
	const convertFilesToAttachments = useCallback(
		(
			files: File[],
			sentAsFile?: AttachedFile["sentAsFile"],
		): AttachedFile[] => {
			const result: AttachedFile[] = [];
			for (const file of files) {
				const filePath = getFilePathForFile(file);
				if (!filePath) {
					new Notice(t("notices.filePathUndetermined"));
					continue;
				}
				result.push({
					id: crypto.randomUUID(),
					kind: "file",
					mimeType: file.type || "application/octet-stream",
					name: file.name,
					path: filePath,
					size: file.size,
					...(sentAsFile ? { sentAsFile } : {}),
				});
			}
			return result;
		},
		[],
	);

	/**
	 * Handle paste event for file attachment.
	 * Images are embedded as Base64 if agent supports it, otherwise sent as resource_link.
	 * Non-image files are sent as resource_link.
	 */
	const handlePasteGuarded = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
		// Sub-agent tabs §4: nothing pastes into a tab that takes no messages.
		if (readOnly) {
			e.preventDefault();
			return;
		}
		void handlePaste(e);
	};
	const handlePaste = useCallback(
		async (e: React.ClipboardEvent) => {
			const items = e.clipboardData?.items;
			if (!items) return;

			// Extract files from clipboard, split by type
			const imageFiles: File[] = [];
			const nonImageFiles: File[] = [];

			for (const item of Array.from(items)) {
				if (item.kind !== "file") continue;
				const file = item.getAsFile();
				if (!file) continue;

				if (
					SUPPORTED_IMAGE_TYPES.includes(
						item.type as SupportedImageType,
					)
				) {
					imageFiles.push(file);
				} else {
					nonImageFiles.push(file);
				}
			}

			if (imageFiles.length === 0 && nonImageFiles.length === 0) return;

			e.preventDefault();

			// I319: same gate as drop and the attach button.
			if (isQueuedRef.current) {
				new Notice(t("notices.attachWhileQueued"));
				return;
			}
			fireAttachIntent();
			const generation = attachGenerationRef.current;

			const newAttachments: AttachedFile[] = [];

			if (imageFiles.length > 0) {
				const imageOutcome = classifyImagePaste({
					supportsImages,
					imageCapabilityKnown,
				});
				if (imageOutcome === "attach-as-image") {
					newAttachments.push(
						...(await convertImagesToAttachments(imageFiles)),
					);
				} else if (imageOutcome === "connecting") {
					// I72: capabilities not loaded yet — show an accurate
					// transient notice and skip these images (avoids the
					// spurious "Could not determine file path" fallback).
					new Notice(
						t(deriveImageIntakeNotice({ via: "paste", lazyState })),
					);
				} else {
					// Caps known, images unsupported: try resource_link
					// fallback (works for files copied from Finder, not for
					// clipboard screenshots).
					const converted = convertFilesToAttachments(
						imageFiles,
						"agent-no-images",
					);
					if (converted.length > 0) {
						newAttachments.push(...converted);
					} else {
						new Notice(t("notices.imagePasteUnsupported"));
					}
				}
			}

			if (nonImageFiles.length > 0) {
				newAttachments.push(
					...convertFilesToAttachments(nonImageFiles),
				);
			}

			addAttachments(newAttachments, generation);
		},
		[
			supportsImages,
			imageCapabilityKnown,
			lazyState,
			fireAttachIntent,
			convertImagesToAttachments,
			convertFilesToAttachments,
			addAttachments,
		],
	);

	/**
	 * The one attach path for files that come from the disk: a drop, or a pick
	 * from the attach button's file picker ([[Agent Console Attachment
	 * Button]]). Images go inline when the agent takes images, otherwise as a
	 * file link (they have a path); other files always go as a file link.
	 */
	const attachFromFiles = useCallback(
		async (files: File[]) => {
			if (files.length === 0) return;
			// I319: nothing gets in while a message is queued.
			if (isQueuedRef.current) {
				new Notice(t("notices.attachWhileQueued"));
				return;
			}
			fireAttachIntent();
			const generation = attachGenerationRef.current;

			const imageFiles: File[] = [];
			const nonImageFiles: File[] = [];
			for (const file of files) {
				if (
					SUPPORTED_IMAGE_TYPES.includes(
						file.type as SupportedImageType,
					)
				) {
					imageFiles.push(file);
				} else if (file.type || file.name) {
					nonImageFiles.push(file);
				}
			}

			const newAttachments: AttachedFile[] = [];

			if (imageFiles.length > 0) {
				const imageOutcome = classifyImagePaste({
					supportsImages,
					imageCapabilityKnown,
				});
				if (imageOutcome === "attach-as-image") {
					newAttachments.push(
						...(await convertImagesToAttachments(imageFiles)),
					);
				} else if (imageOutcome === "connecting") {
					// I72: capabilities not loaded yet — say which wait applies.
					new Notice(
						t(deriveImageIntakeNotice({ via: "attach", lazyState })),
					);
				} else {
					// Files from disk have paths, so a file link works even
					// for agents that don't take images.
					newAttachments.push(
						...convertFilesToAttachments(
							imageFiles,
							"agent-no-images",
						),
					);
				}
			}

			if (nonImageFiles.length > 0) {
				newAttachments.push(
					...convertFilesToAttachments(nonImageFiles),
				);
			}

			addAttachments(newAttachments, generation);
		},
		[
			supportsImages,
			imageCapabilityKnown,
			lazyState,
			fireAttachIntent,
			convertImagesToAttachments,
			convertFilesToAttachments,
			addAttachments,
		],
	);

	/** The attach button: start connecting, then open the OS file picker. */
	const handleAttachClick = useCallback(() => {
		fireAttachIntent();
		fileInputRef.current?.click();
	}, [fireAttachIntent]);

	/**
	 * Files chosen in the picker. Copy the list before resetting the input
	 * (so picking the same file again fires `change`), then attach like a drop
	 * and hand focus back to the composer.
	 */
	const handlePickChange = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			const input = e.currentTarget;
			const files = input.files ? Array.from(input.files) : [];
			input.value = "";
			if (files.length === 0) return;
			void attachFromFiles(files).then(() => {
				textareaRef.current?.focus();
			});
		},
		[attachFromFiles],
	);

	/**
	 * Handle drag over event to allow drop.
	 */
	const handleDragOver = useCallback((e: React.DragEvent) => {
		if (e.dataTransfer?.types.includes("Files")) {
			e.preventDefault();
			e.dataTransfer.dropEffect = "copy";
		}
	}, []);

	/**
	 * Handle drag enter event for visual feedback.
	 * Uses counter to handle child element enter/leave correctly.
	 */
	const handleDragEnter = useCallback((e: React.DragEvent) => {
		if (e.dataTransfer?.types.includes("Files")) {
			e.preventDefault();
			dragCounterRef.current++;
			// Queued: the drop will be refused with a notice (I319), so don't
			// light up as if it would be taken. dragover still accepts the
			// drop so the notice can show and Obsidian doesn't take the file.
			if (dragCounterRef.current === 1 && !isQueuedRef.current) {
				setIsDraggingOver(true);
			}
		}
	}, []);

	/**
	 * Handle drag leave event to reset visual feedback.
	 */
	const handleDragLeave = useCallback((_e: React.DragEvent) => {
		dragCounterRef.current--;
		if (dragCounterRef.current === 0) {
			setIsDraggingOver(false);
		}
	}, []);

	/**
	 * Handle drop event for file attachments.
	 * Images are embedded as Base64 if agent supports it, otherwise sent as resource_link.
	 * Non-image files are always sent as resource_link.
	 */
	const handleDrop = useCallback(
		async (e: React.DragEvent) => {
			dragCounterRef.current = 0;
			setIsDraggingOver(false);

			const files = e.dataTransfer?.files;
			if (!files || files.length === 0) return;

			e.preventDefault();
			await attachFromFiles(Array.from(files));
		},
		[attachFromFiles],
	);

	/**
	 * Common logic for setting cursor position after text replacement. When
	 * `cursorPos` is provided the caret lands there (e.g. the end of an inserted
	 * `@[[note]]` reference); otherwise it falls back to the end of the text.
	 */
	const setTextAndFocus = useCallback(
		(newText: string, cursorPos?: number) => {
			onInputChange(newText);

			// Apply the caret after the controlled re-render commits the value.
			window.setTimeout(() => {
				const textarea = textareaRef.current;
				if (textarea) {
					const pos = cursorPos ?? newText.length;
					textarea.selectionStart = pos;
					textarea.selectionEnd = pos;
					textarea.focus();
				}
			}, 0);
		},
		[onInputChange],
	);

	/**
	 * Handle mention selection from dropdown.
	 */
	const selectMention = useCallback(
		(suggestion: NoteMetadata) => {
			const { newText, newCursorPos } = mentions.selectSuggestion(
				inputValue,
				suggestion,
			);
			setTextAndFocus(newText, newCursorPos);
		},
		[mentions, inputValue, setTextAndFocus],
	);

	/**
	 * Fire a quick prompt chosen from the composer ! dropdown. The prompt is
	 * sent/staged via the engine (gesture → 2×2); the ! token is stripped
	 * from the composer, preserving any surrounding draft text.
	 */
	const selectQuickPrompt = useCallback(
		(
			prompt: QuickPrompt,
			evt?:
				| React.MouseEvent
				| React.KeyboardEvent
				| MouseEvent
				| KeyboardEvent,
		) => {
			// Strip the `!query` token FIRST and hand the stripped composer up so
			// ChatPanel can sync its composer ref BEFORE the engine evaluates
			// (QP-I13). Otherwise the `!query` token counts as a draft → the fire
			// is mis-routed to the unsent-draft insert, and the post-fire
			// setTextAndFocus would clobber it. ChatPanel now owns the composer
			// update (fire clears it / insert lands in it), so we do NOT
			// setTextAndFocus here.
			// `evt` may be a React synthetic (React path) or a native DOM event
			// (the QP-I14 Scope path); normalize to the native event the gesture
			// util reads.
			const native =
				evt && "nativeEvent" in evt ? evt.nativeEvent : evt;
			const { newText: stripped } =
				quickPrompts.selectSuggestion(inputValue);
			onRunQuickPrompt?.(
				prompt,
				quickPromptGestureFromEvent(native),
				stripped,
			);
		},
		[onRunQuickPrompt, quickPrompts, inputValue],
	);

	/**
	 * Create a new quick prompt from the ! create-on-no-match row, then strip
	 * the ! token from the composer (preserving any surrounding draft).
	 */
	const handleCreateQuickPrompt = useCallback(() => {
		const row = quickPrompts.createRow;
		if (!row) return;
		// selectSuggestion strips the `!query` token and returns the remaining
		// composer text (the draft, preserved — No-silent-data-loss).
		const { newText } = quickPrompts.selectSuggestion(inputValue);
		onCreateQuickPrompt?.({
			query: row.query,
			// QP-I11: a from-composer create captures the surviving draft as the
			// new prompt body; otherwise the note gets the placeholder body.
			body: row.fromComposer ? newText : undefined,
		});
		setTextAndFocus(newText);
	}, [quickPrompts, onCreateQuickPrompt, inputValue, setTextAndFocus]);

	/**
	 * Activate the highlighted quick-prompt dropdown row: the create row, or a
	 * prompt fired through the engine with the event’s gesture. Shared by the
	 * React keydown path and the pushed Scope (QP-I14) so both surfaces select
	 * identically. Returns true when it acted on an open quick-prompt dropdown.
	 */
	const activateQuickPromptSelection = useCallback(
		(evt: React.KeyboardEvent | KeyboardEvent): boolean => {
			if (!quickPrompts.isOpen) return false;
			if (
				quickPrompts.createRow &&
				quickPrompts.selectedIndex === quickPrompts.suggestions.length
			) {
				handleCreateQuickPrompt();
				return true;
			}
			const selectedPrompt =
				quickPrompts.suggestions[quickPrompts.selectedIndex];
			if (!selectedPrompt) return false;
			selectQuickPrompt(selectedPrompt, evt);
			return true;
		},
		[quickPrompts, handleCreateQuickPrompt, selectQuickPrompt],
	);

	// QP-I14: while the `!` quick-prompt dropdown is open, claim the Enter
	// combos Obsidian’s DEFAULT editor hotkeys steal (⌥ / ⌘ / ⌘⌥ / ⌘⌥⇧ + Enter
	// → follow-link / open-link-in-new-leaf|split|window). A Scope pushed onto
	// app.keymap outranks the global editor scope (the same mechanism that lets
	// ChatView’s Mod+W beat workspace:close), so these reach the quick-prompt
	// selection instead of being swallowed. Plain Enter and ⌘⇧Enter are NOT
	// bound by Obsidian and keep flowing through React’s handleDropdownKeyPress.
	// The scope lives only while the dropdown is open.
	const activateQuickPromptSelectionRef = useRef(activateQuickPromptSelection);
	activateQuickPromptSelectionRef.current = activateQuickPromptSelection;
	const quickPromptDropdownOpen = quickPrompts.isOpen;
	useEffect(() => {
		if (!quickPromptDropdownOpen) return;
		// Push only while the panel is focused, pop the instant focus leaves
		// (I161). The dropdown-open gate already implies focus, but routing
		// through the focus-gated helper states the invariant once and keeps
		// the view-scope fall-through (I155) from leaking Cmd+W to other leaves.
		return pushScopeWhileFocused(plugin.app, view, (scope) => {
			const handler = (evt: KeyboardEvent): false | void => {
				// Consume (preventDefault) when we acted on the dropdown;
				// otherwise return void so Obsidian falls through to its editor
				// hotkeys.
				if (activateQuickPromptSelectionRef.current(evt)) return false;
			};
			scope.register(["Alt"], "Enter", handler);
			scope.register(["Mod"], "Enter", handler);
			scope.register(["Mod", "Alt"], "Enter", handler);
			scope.register(["Mod", "Alt", "Shift"], "Enter", handler);
		});
	}, [quickPromptDropdownOpen, plugin, view]);

	/**
	 * Overflow "+N" affordance: focus the composer and start a ! search. Inserts
	 * a `!` at line start (a newline is prepended when there is existing draft text) and opens
	 * the quick-prompt dropdown.
	 */
	const handleSearchAll = useCallback(() => {
		const base = inputValue;
		const next =
			base.length === 0 || base.endsWith("\n") ? `${base}!` : `${base}\n!`;
		onInputChange(next);
		window.setTimeout(() => {
			const textarea = textareaRef.current;
			if (textarea) {
				const pos = next.length;
				textarea.selectionStart = pos;
				textarea.selectionEnd = pos;
				textarea.focus();
				quickPrompts.updateSuggestions(next, pos);
			}
		}, 0);
	}, [inputValue, onInputChange, quickPrompts]);

	// "Quick prompts: Search" command → run handleSearchAll on each signal bump
	// (ref so the effect gates only on the signal, not handleSearchAll identity).
	const handleSearchAllRef = useRef(handleSearchAll);
	handleSearchAllRef.current = handleSearchAll;
	const qpSearchSignalSeen = useRef(quickPromptSearchSignal);
	useEffect(() => {
		if (quickPromptSearchSignal === qpSearchSignalSeen.current) return;
		qpSearchSignalSeen.current = quickPromptSearchSignal;
		handleSearchAllRef.current();
	}, [quickPromptSearchSignal]);

	/**
	 * Handle slash command selection from dropdown.
	 */
	const handleSelectSlashCommand = useCallback(
		(command: SlashCommand) => {
			const { newText } = slashCommands.selectSuggestion(
				inputValue,
				command,
			);
			onInputChange(newText);

			// Setup hint overlay if command has hint
			if (command.hint) {
				const cmdText = `/${command.name} `;
				setCommandText(cmdText);
				setHintText(command.hint);
			} else {
				// No hint - clear hint state
				setHintText(null);
				setCommandText("");
			}

			// Place cursor right after command name (before hint text)
			window.setTimeout(() => {
				const textarea = textareaRef.current;
				if (textarea) {
					const cursorPos = command.hint
						? `/${command.name} `.length
						: newText.length;
					textarea.selectionStart = cursorPos;
					textarea.selectionEnd = cursorPos;
					textarea.focus();
				}
			}, 0);
		},
		[slashCommands, inputValue, onInputChange],
	);

	/**
	 * Adjust textarea height based on content.
	 *
	 * I-S13 fix: when the composer is OVERFLOWING (typing while tall / parked at
	 * max-height), `scrollHeight` already reports the true content height, so we
	 * size from it directly and never toggle `height: auto`. That toggle's
	 * momentary relayout — the composer is a flex sibling of the message list —
	 * made the browser revert the message list's scrollTop, which
	 * `useAutoScrollPin` misread as a user scroll-up and unpinned the chat. The
	 * `height: auto` collapse is now only used on the cold shrink path (content
	 * deleted), never on the hot typing path. Styles are written only when the
	 * height actually changes, so the overflow path touches no DOM in steady
	 * state. See utils/textarea-autosize.ts and
	 * 04-initiatives/Agent Console/ACP Scroll Architecture Rework.md § I-S13.
	 */
	const adjustTextareaHeight = useCallback(() => {
		const textarea = textareaRef.current;
		if (!textarea) return;

		const decision = decideTextareaResize({
			scrollHeight: textarea.scrollHeight,
			clientHeight: textarea.clientHeight,
		});

		let height: number;
		if (decision.kind === "apply") {
			// Overflowing: no height:auto toggle → no layout thrash.
			height = decision.heightPx;
		} else {
			// Cold shrink path: collapse once to measure the true content height.
			// Drop the expanded height FIRST — `.agent-client-textarea-expanded`
			// (`height: var(--textarea-height)`) sits later in the cascade than
			// `.agent-client-textarea-auto-height` (`height: auto`) at equal
			// specificity, so leaving it on would win and the element would NOT
			// collapse; the measurement would return the stale expanded height
			// and the composer could never shrink back down.
			textarea.classList.remove("agent-client-textarea-expanded");
			textarea.classList.add("agent-client-textarea-auto-height");
			const collapsed = textarea.scrollHeight;
			textarea.classList.remove("agent-client-textarea-auto-height");
			height = clampTextareaHeight(collapsed);
		}

		// Apply only when something actually changes, so the overflow path never
		// perturbs layout in steady state.
		const nextVar = height > TEXTAREA_MIN_HEIGHT ? `${height}px` : "";
		const currentVar = textarea.style.getPropertyValue("--textarea-height");
		if (nextVar) {
			if (
				currentVar !== nextVar ||
				!textarea.classList.contains("agent-client-textarea-expanded")
			) {
				textarea.classList.add("agent-client-textarea-expanded");
				textarea.style.setProperty("--textarea-height", nextVar);
			}
		} else if (
			currentVar ||
			textarea.classList.contains("agent-client-textarea-expanded")
		) {
			textarea.classList.remove("agent-client-textarea-expanded");
			textarea.style.removeProperty("--textarea-height");
		}
	}, []);

	/**
	 * Handle sending or stopping based on current state.
	 */
	const handleSendOrStop = useCallback(async (overrideText?: string) => {
		const draft = overrideText ?? inputValue;
		if (isSending) {
			await onStopGeneration();
			return;
		}

		// #82 issue 3: a held queued message locks the composer — the Send
		// button must not fire the locked text (Edit/Delete are the actions).
		// (During streaming this is unreachable: isSending short-circuits above
		// to Stop, which stays live for cancel.)
		if (isQueuedSendBlocked({ isQueued, isSending })) return;

		// Allow sending if there's text OR attachments
		if (!draft.trim() && attachedFiles.length === 0) return;

		// Save input value and files before clearing
		const messageToSend = draft.trim();
		const currentFiles = attachedFilesRef.current;
		const filesToSend =
			currentFiles.length > 0 ? [...currentFiles] : undefined;

		// Clear input, files, and hint state immediately. Write the ref too, so
		// an image conversion that finishes before the next render doesn't
		// rebuild from the just-sent list and put those files back.
		onInputChange("");
		attachedFilesRef.current = [];
		onAttachedFilesChange([]);
		setHintText(null);
		setCommandText("");
		resetHistory();

		await onSendMessage(messageToSend, filesToSend);
	}, [
		isSending,
		isQueued,
		inputValue,
		attachedFiles,
		onSendMessage,
		onStopGeneration,
		onInputChange,
		onAttachedFilesChange,
		resetHistory,
	]);

	/**
	 * Handle dropdown keyboard navigation.
	 */
	/**
	 * The single open picker, with `select` bound to the composer-side
	 * selection effects (the hook owns navigation/dismiss; selection touches
	 * composer text, caret/focus, the slash hint overlay, and the quick-prompt
	 * engine fire — all InputArea concerns). Tier 2: this is what collapses the
	 * former 3-way handleDropdownKeyPress ladder into one routed object.
	 */
	const activePicker = useMemo<ActivePicker | null>(() => {
		if (!resolvedPicker) return null;
		return {
			...resolvedPicker,
			select: (evt) => {
				switch (resolvedPicker.kind) {
					case "quick-prompt":
						activateQuickPromptSelection(evt);
						break;
					case "slash": {
						const command =
							slashCommands.suggestions[
								slashCommands.selectedIndex
							];
						if (command) handleSelectSlashCommand(command);
						break;
					}
					case "mention": {
						const note =
							mentions.suggestions[mentions.selectedIndex];
						if (note) selectMention(note);
						break;
					}
				}
			},
		};
	}, [
		resolvedPicker,
		activateQuickPromptSelection,
		slashCommands,
		handleSelectSlashCommand,
		mentions,
		selectMention,
	]);

	/**
	 * Handle dropdown keyboard navigation. Routes every key through the single
	 * priority-resolved {@link ActivePicker} (Tier 2) instead of a 3-way
	 * per-source ladder; source-specific key rules read from `capabilities`.
	 */
	const handleDropdownKeyPress = useCallback(
		(e: React.KeyboardEvent): boolean => {
			if (!activePicker) {
				return false;
			}

			// Arrow navigation — each source owns its clamp-vs-wrap policy
			// (mention/slash clamp, quick-prompt wraps around its create row).
			if (e.key === "ArrowDown") {
				e.preventDefault();
				activePicker.navigate("down");
				return true;
			}

			if (e.key === "ArrowUp") {
				e.preventDefault();
				activePicker.navigate("up");
				return true;
			}

			// Shift+Enter dismisses WITHOUT selecting and WITHOUT inserting a
			// newline, for sources that declare it (mention only — matches
			// Obsidian's link-autocomplete convention, desktop v1.3.5+).
			// dismiss() also keeps the mention closed for this @ run. The slash
			// and quick-prompt pickers do not declare this, so their behavior is
			// unchanged. When no picker is open, the early return above lets
			// Shift+Enter fall through to the normal handler and insert a newline.
			if (
				e.key === "Enter" &&
				e.shiftKey &&
				!e.nativeEvent.isComposing &&
				activePicker.capabilities.dismissOnShiftEnter
			) {
				e.preventDefault();
				activePicker.dismiss();
				return true;
			}

			// Select item (Enter or Tab)
			if (e.key === "Enter" || e.key === "Tab") {
				// Skip Enter during IME composition (allow Tab to still work)
				if (e.key === "Enter" && e.nativeEvent.isComposing) {
					return false;
				}
				// QP-I14: the ⌥ / ⌘ / ⌘⌥ / ⌘⌥⇧ + Enter combos are owned by the
				// source's pushed Scope (it beats Obsidian’s editor link-open
				// hotkeys). If such a keydown also bubbles to React while that
				// source is open, swallow it here so we neither double-fire nor
				// fall through to the send path. Plain Enter and ⌘⇧Enter are not
				// scope-owned and proceed to select normally below.
				if (
					activePicker.capabilities.ownsEnterScopeCombos &&
					e.key === "Enter" &&
					isQuickPromptScopeCombo(e)
				) {
					e.preventDefault();
					return true;
				}
				e.preventDefault();
				activePicker.select(e);
				return true;
			}

			// Close dropdown (Escape). dismiss() for the mention keeps it closed
			// for this @ run so it does not immediately reopen on the next
			// keystroke (the query now allows spaces, so the run persists in the
			// text); slash/quick-prompt simply close.
			if (e.key === "Escape") {
				e.preventDefault();
				activePicker.dismiss();
				return true;
			}

			return false;
		},
		[activePicker],
	);

	// Button disabled state — single source of truth (deriveSendAffordance).
	// Files-attached counts as content; idle/connecting are sendable (I40/I41).
	const readOnly = readOnlyHint !== null;
	const { buttonDisabled: sendDisabled } = deriveSendAffordance({
		lazyState,
		isSending,
		isQueued,
		hasContent: inputValue.trim() !== "" || attachedFiles.length > 0,
		isRestoringSession,
		setupNeeded,
		readOnly,
	});
	// Sub-agent tabs §4: a sub-agent that can't be stopped shows its Stop disabled.
	const isButtonDisabled = sendDisabled || (readOnly && isSending && readOnlyStop !== "active");
	// I527: in a read-only tab the button is inert (focusable, no action)
	// unless it is an active Stop, and its label says what it can do.
	const readOnlyButton =
		readOnlyHint === null
			? undefined
			: {
					label: isSending
						? readOnlyStop === "active"
							? t("chat.readOnlyTab.stopSubagent")
							: t("chat.readOnlyTab.stopUnavailable")
						: t("chat.readOnlyTab.sendOff"),
					inert: !(isSending && readOnlyStop === "active"),
					describedById: readOnlyHintId,
				};

	/**
	 * The send key's action, shared by Enter, the send button and Paste and
	 * send so the three can't drift. `overrideText` (Paste and send) is the
	 * draft to act on instead of `inputValue`: the decision's content and
	 * button-disabled inputs are derived from it, because the composer state
	 * hasn't re-rendered with the pasted text yet. Returns the action run.
	 */
	const runSubmitAction = useCallback(
		(steerRequested: boolean, overrideText?: string): ComposerEnterAction => {
			const draft = overrideText ?? inputValue;
			const hasContent = draft.trim() !== "" || attachedFiles.length > 0;
			const buttonDisabled =
				overrideText === undefined
					? isButtonDisabled
					: deriveSendAffordance({
							lazyState,
							isSending,
							isQueued,
							hasContent,
							isRestoringSession,
							setupNeeded,
							readOnly,
						}).buttonDisabled;
			const action = decideComposerEnterAction({
				isStreaming,
				isSessionReady,
				isButtonDisabled: buttonDisabled,
				isQueued,
				hasContent,
				steerRequested,
				launches,
				queuedIsAction: isQueuedAction,
			});
			if (action === "sendQueuedNow") {
				// Steer gesture on the locked composer = the banner's
				// Send now (keyboard-first parity).
				onSendQueuedNow?.();
			} else if (action === "send") {
				void handleSendOrStop(overrideText);
			} else if (action === "queue") {
				// Queue Next Message (#82): while the agent is streaming (or
				// the session isn't ready), the send key queues the next
				// message. The composer text stays in place (it becomes the
				// locked queued message). The toolbar button remains Stop so
				// cancelling the live turn stays reachable.
				isQueuedRef.current = true;
				onQueueMessage?.(draft.trim(), attachedFilesRef.current);
			} else if (action === "steer") {
				// Mid-Stream Steering (#81): the steer gesture while a turn
				// is streaming interrupts it and sends the composer text as
				// the next prompt. The composer text stays in place (locked,
				// showing the steering banner) until the cancel settles and
				// the redirect flushes.
				isQueuedRef.current = true;
				onSteerMessage?.(draft.trim(), attachedFilesRef.current);
			}
			return action;
		},
		[
			inputValue,
			attachedFiles,
			isButtonDisabled,
			lazyState,
			isSending,
			isQueued,
			isRestoringSession,
			setupNeeded,
			isStreaming,
			isSessionReady,
			launches,
			isQueuedAction,
			onSendQueuedNow,
			handleSendOrStop,
			onQueueMessage,
			onSteerMessage,
		],
	);

	/**
	 * Send-button click. Makes the SAME decision as the send key
	 * (decideComposerEnterAction, without the steer gesture): with no live
	 * session it queues and keeps the composer text locked in place, so an
	 * Edit after a failed start gives the text back. Calling handleSendOrStop
	 * directly cleared the composer first and lost the message (I233).
	 * While sending the button is Stop, so that path is unchanged.
	 */
	const handleSendButton = useCallback(() => {
		if (isSending) {
			void handleSendOrStop();
			return;
		}
		runSubmitAction(false);
	}, [isSending, handleSendOrStop, runSubmitAction]);

	/**
	 * Paste and send ([[Agent Console Paste and Go]]), from the composer's
	 * right-click menu: paste the text at the paste point, then run the plain
	 * Enter action on the combined draft. Called through
	 * `pasteIntoComposerAndSubmitRef`, so it decides on the composer state at
	 * delivery time (after the menu click and the clipboard read), not the
	 * state from when the menu opened.
	 */
	const pasteIntoComposerAndSubmit = (
		text: string,
		pastePoint: PastePoint | null,
	) => {
		const decision = decidePasteAndSend({ isQueued, setupNeeded });
		if (decision.kind === "setup") {
			new Notice(t("notices.pasteAndSend.setup"));
			return;
		}
		if (decision.kind === "locked") {
			new Notice(t("notices.pasteAndSend.locked"));
			return;
		}
		const textarea = textareaRef.current;
		const range = pasteRange(pastePoint, {
			start: textarea ? textarea.selectionStart : null,
			end: textarea ? textarea.selectionEnd : null,
		});
		const combined = insertAtSelection(
			inputValue,
			range.start,
			range.end,
			text,
		);
		// Paste and send submits; it never picks a picker row.
		mentions.close();
		slashCommands.close();
		quickPrompts.close();
		const action = runSubmitAction(false, combined);
		if (action === "queue" || action === "none") {
			// The composer shows what was pasted (locked when queued), with
			// the same hint/history reset a typed change gets.
			onInputChange(combined);
			setHintText(null);
			setCommandText("");
			resetHistory();
		}
		// A send, queue or launch shows in the composer the user just
		// right-clicked; only "not sent" needs saying.
		if (action === "none") new Notice(t("notices.pasteAndSend.notSent"));
	};
	const pasteIntoComposerAndSubmitRef = useRef(pasteIntoComposerAndSubmit);
	pasteIntoComposerAndSubmitRef.current = pasteIntoComposerAndSubmit;
	const onInputChangeRef = useRef(onInputChange);
	onInputChangeRef.current = onInputChange;

	/**
	 * Where Paste and send inserts, recorded on the press that opens the
	 * menu: on macOS a contextual click selects the word under the pointer
	 * before `contextmenu` fires, and a send can't be undone. Taken (and
	 * cleared) by the context-menu handler, cleared by any other press and by
	 * every keydown, so a keyboard-opened menu uses the current selection.
	 * Not tied to the menu's lifetime: with native menus on, Obsidian hides
	 * the menu before the item's click runs.
	 */
	const pastePointRef = useRef<PastePoint | null>(null);
	const handleComposerMouseDown = useCallback(
		(e: React.MouseEvent<HTMLTextAreaElement>) => {
			const ta = e.currentTarget;
			pastePointRef.current = pastePointForPress({
				button: e.button,
				ctrlKey: e.ctrlKey,
				isMac: Platform.isMacOS === true,
				isActiveElement: ta.ownerDocument.activeElement === ta,
				selectionStart: ta.selectionStart,
				selectionEnd: ta.selectionEnd,
			});
		},
		[],
	);

	/**
	 * The composer's right-click menu, in place of Obsidian's built-in
	 * text-field menu (which a plugin can't extend). Clipboard items run the
	 * window's webContents actions, as Obsidian's editor menu does, so a
	 * paste is a real paste event (attachments, undo); without them they fall
	 * back to `navigator.clipboard`.
	 */
	const handleComposerContextMenu = useCallback(
		(e: React.MouseEvent<HTMLTextAreaElement>) => {
			e.preventDefault();
			const ta = e.currentTarget;
			const pastePoint = pastePointRef.current;
			pastePointRef.current = null;
			const win = ta.ownerDocument.defaultView ?? activeWindow;
			const state = deriveComposerMenuState({
				value: ta.value,
				selectionStart: ta.selectionStart,
				selectionEnd: ta.selectionEnd,
				readOnly: ta.readOnly,
				isMac: Platform.isMacOS === true,
			});
			const selectedText = () =>
				ta.value.slice(
					Math.min(ta.selectionStart, ta.selectionEnd),
					Math.max(ta.selectionStart, ta.selectionEnd),
				);
			const withRole =
				(role: EditRole, fallback?: () => Promise<void>) => () => {
					ta.focus();
					if (runEditRole(win, role)) return;
					// The menu's states are a snapshot from when it opened;
					// a text-changing fallback re-checks the lock.
					void fallback?.().catch(() => undefined);
				};
			const pasteText = async () => {
				const text = await win.navigator.clipboard.readText();
				if (isQueuedRef.current) return;
				onInputChangeRef.current(
					insertAtSelection(
						ta.value,
						ta.selectionStart,
						ta.selectionEnd,
						text,
					),
				);
			};
			showComposerContextMenu(e, state, {
				lookUp: withRole("showDefinitionForSelection"),
				copy: withRole("copy", () =>
					win.navigator.clipboard.writeText(selectedText()),
				),
				cut: withRole("cut", async () => {
					if (isQueuedRef.current) return;
					const start = Math.min(ta.selectionStart, ta.selectionEnd);
					const end = Math.max(ta.selectionStart, ta.selectionEnd);
					await win.navigator.clipboard.writeText(
						ta.value.slice(start, end),
					);
					if (isQueuedRef.current) return;
					onInputChangeRef.current(
						ta.value.slice(0, start) + ta.value.slice(end),
					);
				}),
				paste: withRole("paste", pasteText),
				pasteAsPlainText: withRole("pasteAndMatchStyle", pasteText),
				pasteAndSend: () => {
					// The action belongs to this composer: keep focus here,
					// as a send does (a send refocuses through ChatPanel).
					ta.focus();
					void runPasteAndSend({
						readClipboard: createClipboardReader({
							readSystem: () => readSystemClipboardText(),
							readNavigator: () =>
								win.navigator.clipboard.readText(),
						}),
						// Through the ref: decide on the state at delivery
						// time, not the state when the menu opened.
						deliver: (text) =>
							pasteIntoComposerAndSubmitRef.current(
								text,
								pastePoint,
							),
						notify: (key) => new Notice(t(key)),
					});
				},
			});
		},
		[],
	);

	/**
	 * I358: true while the Enter key that is down was first pressed during the
	 * textarea's current focus. A held Enter that began on another control
	 * (the "Jump to latest" pill, "+N", a banner button) keeps sending repeat
	 * keydowns after focus moves here; those must not send, queue, steer, pick
	 * a row or type newlines. Cleared on Enter keyup, blur and focus.
	 */
	const enterPressStartedHereRef = useRef(false);
	const clearEnterPress = useCallback(() => {
		enterPressStartedHereRef.current = false;
	}, []);
	const handleKeyUp = useCallback((e: React.KeyboardEvent) => {
		if (e.key === "Enter") enterPressStartedHereRef.current = false;
	}, []);

	/**
	 * Handle keyboard events in the textarea.
	 */
	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent) => {
			// Paste and send's paste point belongs to a mouse-opened menu
			// only; a keyboard-opened one uses the current selection.
			pastePointRef.current = null;
			// I358: before every early return, so a press that starts here
			// and picks a row still counts as started here, and a foreign
			// repeat can't reach the picker ("+N" opens one) or the send path.
			if (e.key === "Enter" && !e.repeat) {
				enterPressStartedHereRef.current = true;
			}
			if (e.key === "Enter" && e.repeat && !enterPressStartedHereRef.current) {
				e.preventDefault();
				return;
			}

			// Handle dropdown navigation first
			if (handleDropdownKeyPress(e)) {
				return;
			}

			// Handle input history navigation (ArrowUp/ArrowDown)
			if (handleHistoryKeyDown(e, textareaRef.current)) {
				return;
			}

			// Normal input handling - check if should send based on shortcut setting
			const hasCmdCtrl = e.metaKey || e.ctrlKey;
			if (
				e.key === "Enter" &&
				(!e.nativeEvent.isComposing || hasCmdCtrl)
			) {
				const shouldSend =
					settings.sendMessageShortcut === "enter"
						? !e.shiftKey // Enter mode: send unless Shift is pressed
						: hasCmdCtrl; // Cmd+Enter mode: send only with Cmd/Ctrl

				if (shouldSend) {
					e.preventDefault();
					// I358: a send, queue, steer or Send now only comes from a
					// fresh press. A held Enter otherwise fires again once the
					// composer re-renders (a held steer turned into Send now).
					if (e.repeat) return;
					// #81: is this the (mode-aware) steer gesture? Both steer
					// combos carry the Mod key, so they always pass the
					// shouldSend gate above and reach here.
					const steerRequested = isSteerGesture({
						hasCmdCtrl,
						shiftKey: e.shiftKey,
						sendShortcut: settings.sendMessageShortcut,
					});
					runSubmitAction(steerRequested);
				}
				// If not shouldSend, allow default behavior (newline)
			}
		},
		[
			handleDropdownKeyPress,
			handleHistoryKeyDown,
			settings.sendMessageShortcut,
			runSubmitAction,
		],
	);

	/**
	 * Handle input changes in the textarea.
	 */
	const handleInputChange = useCallback(
		(e: React.ChangeEvent<HTMLTextAreaElement>) => {
			const newValue = e.target.value;
			const cursorPosition = e.target.selectionStart || 0;

			onInputChange(newValue);

			// Hide hint overlay when user modifies the input
			if (hintText) {
				const expectedText = commandText + hintText;
				if (newValue !== expectedText) {
					setHintText(null);
					setCommandText("");
				}
			}

			// Update mention suggestions
			void mentions.updateSuggestions(newValue, cursorPosition);

			// Update slash command suggestions
			slashCommands.updateSuggestions(newValue, cursorPosition);

			// Update quick-prompt (! trigger) suggestions
			quickPrompts.updateSuggestions(newValue, cursorPosition);
		},
		[
			logger,
			hintText,
			commandText,
			mentions,
			slashCommands,
			quickPrompts,
			onInputChange,
		],
	);

	// Adjust textarea height when input changes. useLayoutEffect (pre-paint) so
	// the collapse lands in the SAME frame the text changes: with a post-paint
	// useEffect, clearing the composer on a !/@ pick painted one frame at the
	// stale (taller) height before collapsing — a visible flicker, worst in a
	// narrow pane where the trigger text had wrapped (QP-I19).
	useLayoutEffect(() => {
		adjustTextareaHeight();
	}, [inputValue, adjustTextareaHeight]);

	// Auto-focus textarea on mount; place the caret at the end so a restored
	// unsent draft (#94) is ready to keep typing instead of caret-at-start
	// (TP-I03). Empty composer → end === 0, unchanged.
	useEffect(() => {
		window.setTimeout(() => {
			focusComposerAtEnd(textareaRef.current);
		}, 0);
	}, []);

	// #82 issue 1: when a queued message is unlocked (Edit) or discarded
	// (Delete), return focus to the composer with the cursor at the end so the
	// user can keep typing immediately — without this, Edit unlocks the text
	// but leaves focus nowhere.
	const prevIsQueuedRef = useRef(isQueued);
	useEffect(() => {
		const wasQueued = prevIsQueuedRef.current;
		prevIsQueuedRef.current = isQueued;
		if (wasQueued && !isQueued) {
			window.setTimeout(() => {
				const el = textareaRef.current;
				if (!el) return;
				el.focus();
				const end = el.value.length;
				el.setSelectionRange(end, end);
			}, 0);
		}
	}, [isQueued]);

	// Focus textarea when this tab becomes active (I19)
	// Tabs are kept mounted and hidden via display:none; without this, hotkey-
	// driven tab switches leave focus on the previously active tab's textarea.
	// Skipped while the tab rail keeps focus after a keyboard close of the
	// active key (I301).
	useEffect(() => {
		if (isActive) {
			window.setTimeout(() => {
				const el = textareaRef.current;
				if (!el || isActivationRefocusHeld(el.ownerDocument)) return;
				el.focus();
			}, 0);
		}
	}, [isActive]);

	// Focus the composer when the tab's agent changes (agent switch / new chat
	// with a different agent) so the user can type immediately — without this,
	// switching via the header menu leaves focus on the menu, not the composer
	// (studio smoke (c), 2026-06-25). prevAgentIdRef gates to actual changes
	// (not mount, which the mount effect above already handles); isActive gates
	// out background tabs so a swap there can't steal focus.
	const prevAgentIdRef = useRef(agentId);
	useEffect(() => {
		const prev = prevAgentIdRef.current;
		prevAgentIdRef.current = agentId;
		if (prev !== agentId && isActive) {
			window.setTimeout(() => {
				focusComposerAtEnd(textareaRef.current);
			}, 0);
		}
	}, [agentId, isActive]);

	// Focus textarea when the ACP panel regains visibility from another
	// Obsidian pane. The isActive effect above only fires on tab switches
	// within ACP, not on leaf-level focus changes. (I26)
	const panelWasVisibleRef = useRef(true);
	useEffect(() => {
		const textarea = textareaRef.current;
		if (!textarea) return;

		const observer = new IntersectionObserver(
			([entry]) => {
				const visible = entry.isIntersecting;
				if (visible && !panelWasVisibleRef.current && isActive) {
					window.setTimeout(() => {
						const el = textareaRef.current;
						// Tab activation shows the composer too; the rail may be
						// holding focus after a keyboard close (I301).
						if (!el || isActivationRefocusHeld(el.ownerDocument)) return;
						el.focus();
					}, 0);
				}
				panelWasVisibleRef.current = visible;
			},
			{ threshold: 0.1 },
		);
		observer.observe(textarea);
		return () => observer.disconnect();
	}, [isActive]);

	// Restore message when provided (e.g., after cancellation)
	// Only restore if input is empty to avoid overwriting user's new input
	useEffect(() => {
		if (restoredMessage) {
			if (!inputValue.trim()) {
				onInputChange(restoredMessage);
				// Focus and place cursor at end
				window.setTimeout(() => {
					if (textareaRef.current) {
						textareaRef.current.focus();
						textareaRef.current.selectionStart =
							restoredMessage.length;
						textareaRef.current.selectionEnd =
							restoredMessage.length;
					}
				}, 0);
			}
			onRestoredMessageConsumed();
		}
	}, [restoredMessage, onRestoredMessageConsumed, inputValue, onInputChange]);

	// Placeholder text — while streaming, teach BOTH keybindings (#82 queue +
	// #81 steer). The labels are mode-aware (so they never show the send key as
	// the steer key) and platform-labeled via utils/platform.ts (⌘ on macOS,
	// Ctrl elsewhere).
	const enterModeSend = settings.sendMessageShortcut === "enter";
	const queueKeyLabel = enterModeSend
		? ENTER_KEY
		: modCombo(MOD_KEY, ENTER_KEY);
	const steerKeyLabel = enterModeSend
		? modCombo(MOD_KEY, ENTER_KEY)
		: modCombo(MOD_KEY, SHIFT_KEY, ENTER_KEY);
	const placeholder = buildComposerPlaceholder({
		agentLabel,
		hasCommands: availableCommands.length > 0,
		hasQuickPrompts: hasQuickPrompts ?? false,
		isStreaming,
		isQueued,
		queueKeyLabel,
		steerKeyLabel,
		setupNeeded,
	});

	return (
		<div className="agent-client-chat-input-container">
			{/* Error Overlay - displayed above input */}
			{errorInfo && (
				<ErrorBanner
					errorInfo={errorInfo}
					onClose={onClearError}
					showEmojis={showEmojis}
					view={view}
				/>
			)}

			{/* Agent Update Notification - hidden when error is showing */}
			{!errorInfo && agentUpdateNotification && (
				<ErrorBanner
					errorInfo={agentUpdateNotification}
					onClose={onClearAgentUpdate}
					showEmojis={showEmojis}
					view={view}
					variant={agentUpdateNotification.variant}
				/>
			)}

			{/* Mention Dropdown */}
			{mentions.isOpen && (
				<SuggestionPopup
					items={mentions.suggestions.map(noteToPickerItem)}
					instructions={mentionInstructions()}
					selectedIndex={mentions.selectedIndex}
					onSelect={(index) => {
						const note = mentions.suggestions[index];
						if (note) selectMention(note);
					}}
					onClose={mentions.close}
				/>
			)}

			{/* Slash Command Dropdown */}
			{slashCommands.isOpen && (
				<SuggestionPopup
					items={slashCommands.suggestions.map(
						slashCommandToPickerItem,
					)}
					instructions={slashInstructions()}
					selectedIndex={slashCommands.selectedIndex}
					onSelect={(index) => {
						const command = slashCommands.suggestions[index];
						if (command) handleSelectSlashCommand(command);
					}}
					onClose={slashCommands.close}
				/>
			)}

			{/* Quick Prompt (! trigger) Dropdown */}
			{quickPrompts.isOpen && (
				<SuggestionPopup
					items={quickPrompts.suggestions.map(
						quickPromptToPickerItem,
					)}
					instructions={quickPromptInstructions(
						quickPrompts.createRow != null &&
							quickPrompts.selectedIndex ===
								quickPrompts.suggestions.length,
					)}
					selectedIndex={quickPrompts.selectedIndex}
					onSelect={(index, evt) => {
						const prompt = quickPrompts.suggestions[index];
						if (prompt) selectQuickPrompt(prompt, evt);
					}}
					createRow={quickPrompts.createRow}
					onCreate={handleCreateQuickPrompt}
					onClose={quickPrompts.close}
				/>
			)}

			{/* Ephemeral contextual quick-prompt chips — directly above the box.
			    Renders nothing when no resting prompts match (S3). */}
			{quickPromptPrompts && (
				<QuickPromptBar
					prompts={quickPromptPrompts}
					hasPendingQueue={quickPromptHasPendingQueue ?? false}
					onFire={onRunQuickPrompt ?? (() => undefined)}
					onSearchAll={handleSearchAll}
					onChipContextMenu={(prompt, evt) =>
						plugin.showQuickPromptChipMenu(prompt, evt)
					}
				/>
			)}

			{/* Input Box - flexbox container with border */}
			<div
				className={`agent-client-chat-input-box ${isDraggingOver ? "agent-client-dragging-over" : ""} ${isQueued ? "agent-client-queued" : ""}`}
				role="presentation"
				onDragOver={handleDragOver}
				onDragEnter={handleDragEnter}
				onDragLeave={handleDragLeave}
				onDrop={(e) => {
					if (readOnly) {
						e.preventDefault();
						return;
					}
					void handleDrop(e);
				}}
			>
				{/* Queued banner (#82). Not shown during a steer (#81): the
				    steer window is instant, so the transient "stopping…" banner
				    was imperceptible and confusing (I164) — the composer just
				    locks briefly with no banner, and the redirect sends. */}
				{isQueued && !isSteering && (
					<div
						className="agent-client-queued-banner"
						role="status"
						aria-live="polite"
					>
						<span
							className="agent-client-queued-banner-icon"
							aria-hidden="true"
							ref={(el) => {
								if (el) setIcon(el, "clock");
							}}
						/>
						<span className="agent-client-queued-banner-text">
							{buildQueuedBanner({
								agentLabel,
								isSessionReady,
								isAction: isQueuedAction,
								connectFailed: lazyState === "error",
								sessionGone,
							})}
						</span>
						<div className="agent-client-queued-banner-actions">
							{/* Buttons come from one resolver (deriveQueuedBannerActions).
							    A held ACTION gets only Cancel: Delete would emit
							    clearComposer and wipe an unrelated draft (A2UI-I08). */}
							{deriveQueuedBannerActions({
								isAction: isQueuedAction,
								isSessionReady,
							}).map((kind) => {
								switch (kind) {
									case "sendNow":
										return (
											<button
												key={kind}
												type="button"
												className="agent-client-queued-send-now"
												// The shared helper owns label-in-name and the
												// locale separator, so the catalog carries only
												// the reason (I199).
												ref={tooltipRef({
													visibleLabel: t("chat.composer.sendNow"),
													reason: t("chat.composer.sendNowReason", {
														key: steerKeyLabel,
													}),
												})}
												onClick={() => onSendQueuedNow?.()}
											>
												{t("chat.composer.sendNow")}
											</button>
										);
									case "edit":
										return (
											<button
												key={kind}
												type="button"
												className="agent-client-queued-edit"
												onClick={() => onEditQueued?.()}
											>
												{t("chat.composer.edit")}
											</button>
										);
									case "delete":
										return (
											<button
												key={kind}
												type="button"
												className="agent-client-queued-delete"
												onClick={() => onDeleteQueued?.()}
											>
												{t("chat.composer.delete")}
											</button>
										);
									case "cancel":
										// Cancel releases the slot and leaves the composer
										// untouched (editQueued semantics).
										return (
											<button
												key={kind}
												type="button"
												className="agent-client-queued-edit"
												onClick={() => onEditQueued?.()}
											>
												{t("modals.common.cancel")}
											</button>
										);
								}
							})}
						</div>
					</div>
				)}

				{/* Text column (text area + attachment strip) beside the composer
				    rail, so the rail stays directly above Send even when files
				    are attached. */}
				<div className="agent-client-composer-row">
				<div className="agent-client-composer-main">
				{/* Textarea with Hint Overlay */}
				<div className="agent-client-textarea-wrapper">
					<textarea
						ref={setComposerNode}
						value={inputValue}
						onChange={handleInputChange}
						onKeyDown={handleKeyDown}
						onMouseDown={handleComposerMouseDown}
						onContextMenu={handleComposerContextMenu}
						onKeyUp={handleKeyUp}
						onFocus={clearEnterPress}
						onBlur={clearEnterPress}
						onPaste={handlePasteGuarded}
						placeholder={readOnlyHint ?? placeholder}
						disabled={readOnly}
						className="agent-client-chat-input-textarea"
						rows={1}
						spellCheck={obsidianSpellcheck}
						readOnly={isQueued}
						aria-label={
							isQueued
								? t("chat.composer.queuedLocked")
								: undefined
						}
					/>
					{hintText && (
						<div
							className="agent-client-hint-overlay"
							aria-hidden="true"
						>
							<span className="agent-client-invisible">
								{commandText}
							</span>
							<span className="agent-client-hint-text">
								{hintText}
							</span>
						</div>
					)}
				</div>

				{/* Attachment Preview Strip (images + file references) */}
				<AttachmentStrip
					files={attachedFiles}
					onRemove={removeFile}
					locked={isQueued}
					onFocusComposer={focusComposer}
				/>
				</div>
				<ComposerRail>
					{attachIntake.kind !== "hidden" && (
						<AttachButton
							intake={attachIntake}
							onActivate={handleAttachClick}
						/>
					)}
				</ComposerRail>
				{attachIntake.kind !== "hidden" && (
					<input
						ref={fileInputRef}
						type="file"
						multiple
						className="agent-client-attach-input"
						tabIndex={-1}
						aria-hidden="true"
						onChange={handlePickChange}
					/>
				)}
				</div>

				{/* Input Actions (Config Options / Mode Selector / Model Selector + Send Button) */}
				<InputToolbar
					isSending={isSending}
					isButtonDisabled={isButtonDisabled}
					hasContent={
						inputValue.trim() !== "" || attachedFiles.length > 0
					}
					onSendOrStop={handleSendButton}
					modes={modes}
					onModeChange={onModeChange}
					models={models}
					onModelChange={onModelChange}
					configOptions={configOptions}
					onConfigOptionChange={onConfigOptionChange}
					composerPickers={composerPickers}
					autoAllow={autoAllow}
					usage={usage}
					lazyState={lazyState}
					readOnly={readOnlyButton}
				/>
				{readOnlyHint !== null && (
					<span className="agent-client-visually-hidden" id={readOnlyHintId} aria-hidden="true">
						{readOnlyHint}
					</span>
				)}
			</div>
		</div>
	);
}
