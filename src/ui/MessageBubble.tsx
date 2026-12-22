import type { PermissionScopeChoice } from "../types/chat";
import {
	findNoteReferences,
	resolveNoteReference,
} from "../utils/mention-parser";
import * as React from "react";
const { useState, useCallback, useId, useRef, useSyncExternalStore } = React;
import { setIcon, setTooltip } from "obsidian";
import type { ChatMessage, MessageContent, Role } from "../types/chat";
import { isTurnPrompt } from "../resolvers/turn-prompt";
import type { AcpClient } from "../acp/acp-client";
import type AgentClientPlugin from "../plugin";
import { deriveNewLeaf } from "../utils/link-leaf";
import { MarkdownRenderer, type ResolveSessionName } from "./shared/MarkdownRenderer";
import { deriveNotifyExcerpt } from "../resolvers/notify-row";
import { revealSessionTab, useSessionHeld, useSessionSaved } from "./helper-link-ports";
import { localDayStore } from "../services/local-day-store";
import { TerminalBlock } from "./TerminalBlock";
import { HelperLinkContext, OpenHelperButton, ToolCallBlock } from "./ToolCallBlock";
import type { ToolRunState } from "../resolvers/turn-activity";
import { LucideIcon } from "./shared/IconButton";
import { A2uiSurfaceHost } from "./A2uiSurfaceHost";
import { segmentAssistantMessage } from "../services/a2ui/segmenter";
import { deriveA2uiActionMessageView } from "../services/a2ui/action";
import { hasNonEmptyText } from "../resolvers/reply-start-target";
import type { A2uiBubbleContext } from "../services/a2ui/bubble-context";
import { t } from "../i18n";
import { TimeStamp, formatStampTime } from "./TimeStamp";
import { WORKING_ENDED_KEYS, readWorkingEnd } from "../services/message-state";

// ---------------------------------------------------------------------------
// TextWithMentions (internal helper)
// ---------------------------------------------------------------------------

interface TextWithMentionsProps {
	text: string;
	plugin: AgentClientPlugin;
	autoMentionContext?: {
		noteName: string;
		notePath: string;
		selection?: {
			fromLine: number;
			toLine: number;
		};
	};
}

// Function to render text with @mentions and optional auto-mention
function TextWithMentions({
	text,
	plugin,
	autoMentionContext,
}: TextWithMentionsProps): React.ReactElement {
	const parts: React.ReactNode[] = [];

	// The active file is the source for OPENING a link (C); resolution itself
	// uses an empty source path (see below).
	const sourcePath = plugin.app.workspace.getActiveFile()?.path ?? "";

	// Add auto-mention badge first if provided
	if (autoMentionContext) {
		const displayText = autoMentionContext.selection
			? `@${autoMentionContext.noteName}:${autoMentionContext.selection.fromLine}-${autoMentionContext.selection.toLine}`
			: `@${autoMentionContext.noteName}`;

		parts.push(
			<span
				key="auto-mention"
				className="agent-client-text-mention"
				role="link"
				tabIndex={0}
				onClick={(e) => {
					void plugin.app.workspace.openLinkText(
						autoMentionContext.notePath,
						sourcePath,
						deriveNewLeaf(e.nativeEvent),
					);
				}}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						void plugin.app.workspace.openLinkText(
							autoMentionContext.notePath,
							sourcePath,
							"tab",
						);
					}
				}}
				onAuxClick={(e) => {
					if (e.button !== 1) return;
					e.preventDefault();
					void plugin.app.workspace.openLinkText(
						autoMentionContext.notePath,
						sourcePath,
						"tab",
					);
				}}
			>
				{displayText}
			</span>,
		);
		parts.push("\n");
	}

	let lastIndex = 0;

	// Both forms, outside code ([[Wikilink Note References in the Composer]]).
	// Resolution uses an empty source path, the same as the pill and the
	// inlined body, so the chip opens the note that was attached.
	for (const ref of findNoteReferences(text)) {
		if (ref.start > lastIndex) {
			parts.push(text.slice(lastIndex, ref.start));
		}
		const typed = text.slice(ref.start, ref.end);
		const label = ref.alias ?? ref.linkpath;
		const file = resolveNoteReference(plugin.app.metadataCache, ref.linkpath);

		if (file) {
			parts.push(
				<span
					key={ref.start}
					className="agent-client-text-mention"
					role="link"
					tabIndex={0}
					onClick={(e) => {
						void plugin.app.workspace.openLinkText(
							file.path,
							sourcePath,
							deriveNewLeaf(e.nativeEvent),
						);
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							void plugin.app.workspace.openLinkText(
								file.path,
								sourcePath,
								"tab",
							);
						}
					}}
					onAuxClick={(e) => {
						if (e.button !== 1) return;
						e.preventDefault();
						void plugin.app.workspace.openLinkText(
							file.path,
							sourcePath,
							"tab",
						);
					}}
				>
					{ref.form === "at" ? `@${label}` : label}
				</span>,
			);
		} else {
			// No such note: the at-form keeps the plain `@Name#H|alias` it
			// always showed (everything inside the brackets); a bare link
			// renders exactly as typed.
			parts.push(ref.form === "at" ? `@${typed.slice(3, -2)}` : typed);
		}

		lastIndex = ref.end;
	}

	// Add any remaining text
	if (lastIndex < text.length) {
		parts.push(text.slice(lastIndex));
	}

	return <div className="agent-client-text-with-mentions">{parts}</div>;
}

// ---------------------------------------------------------------------------
// CollapsibleThought (internal helper)
// ---------------------------------------------------------------------------

interface CollapsibleThoughtProps {
	text: string;
	plugin: AgentClientPlugin;
}

function CollapsibleThought({ text, plugin }: CollapsibleThoughtProps) {
	const [isExpanded, setIsExpanded] = useState(false);
	const showEmojis = plugin.settings.displaySettings.showEmojis;

	return (
		<div
			className="agent-client-collapsible-thought"
			role="button"
			tabIndex={0}
			onClick={() => setIsExpanded(!isExpanded)}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					setIsExpanded(!isExpanded);
				}
			}}
			aria-expanded={isExpanded}
		>
			<div className="agent-client-collapsible-thought-header">
				{showEmojis && (
					<LucideIcon
						name="lightbulb"
						className="agent-client-collapsible-thought-label-icon"
					/>
				)}
				Thinking
				<LucideIcon
					name={isExpanded ? "chevron-down" : "chevron-right"}
					className="agent-client-collapsible-thought-icon"
				/>
			</div>
			{isExpanded && (
				<div className="agent-client-collapsible-thought-content">
					<MarkdownRenderer text={text} plugin={plugin} />
				</div>
			)}
		</div>
	);
}

// ---------------------------------------------------------------------------
// A2UI (agent-emitted interactive prompts) wiring
// ---------------------------------------------------------------------------

export type { A2uiBubbleContext } from "../services/a2ui/bubble-context";

/**
 * Assistant text with a2ui segmentation (D11): markdown segments go through
 * MarkdownRenderer as before; closed a2ui fences mount surface hosts as
 * SIBLINGS so streaming re-renders never unmount them.
 */
function AssistantTextWithSurfaces({
	text,
	plugin,
	a2ui,
	isStreamingTurn,
	messageIndex,
	resolveSessionName,
}: {
	text: string;
	plugin: AgentClientPlugin;
	a2ui: A2uiBubbleContext;
	isStreamingTurn: boolean;
	messageIndex: number;
	resolveSessionName?: ResolveSessionName;
}): React.ReactElement {
	const helperLinks = React.useContext(HelperLinkContext);
	const segments = segmentAssistantMessage(text);
	return (
		<>
			{segments.map((segment, i) =>
				segment.kind === "markdown" ? (
					<MarkdownRenderer
						key={`md-${i}`}
						text={segment.text}
						plugin={plugin}
						resolveSessionName={resolveSessionName}
						revealOrOpenSession={helperLinks?.revealOrOpenSession}
					/>
				) : (
					<A2uiSurfaceHost
						key={`a2ui-${segment.index}`}
						body={segment.body}
						fenceText={segment.fenceText}
						plugin={plugin}
						answeredComponentId={answeredFor(a2ui.answers, segment.body)}
						isFirstDefinition={(surfaceId) =>
							a2ui.isFirstDefinition(surfaceId, {
								messageIndex,
								surfaceIndex: segment.index,
							})
						}
						isLatestDefinition={(surfaceId) =>
							a2ui.latestSurfaceId === null ||
							a2ui.latestSurfaceId === surfaceId
						}
						isStreamingTurn={isStreamingTurn}
						onActivate={a2ui.onActivate}
					/>
				),
			)}
		</>
	);
}

/** Read the surfaceId off a fence body without full validation (answers lookup). */
function answeredFor(
	answers: ReadonlyMap<string, string>,
	body: string,
): string | null {
	try {
		const parsed = JSON.parse(body.trim()) as {
			createSurface?: { surfaceId?: unknown };
		};
		const surfaceId = parsed?.createSurface?.surfaceId;
		return typeof surfaceId === "string"
			? (answers.get(surfaceId) ?? null)
			: null;
	} catch {
		return null;
	}
}

/**
 * A user message that carries an a2ui action fence renders compactly (D14):
 * the human-readable summary line stays visible; the canonical envelope sits
 * behind a native disclosure whose summary is derived from the PAYLOAD, so a
 * deceptive label is inspectable. Fences in user messages never activate
 * (T08) — this is display only.
 */
function UserTextWithActions({
	text,
	plugin,
	autoMentionContext,
}: TextWithMentionsProps): React.ReactElement {
	// One resolver owns this decision (I179) — MessageBubble reads the same one
	// to publish the alignment modifier class, so the two cannot diverge.
	const view = deriveA2uiActionMessageView(text);
	if (view === null) {
		return (
			<TextWithMentions
				text={text}
				plugin={plugin}
				autoMentionContext={autoMentionContext}
			/>
		);
	}
	const { before, after, summary: payloadSummary } = view;
	return (
		<div className="agent-client-a2ui-action-message">
			{before.length > 0 && (
				<TextWithMentions text={before} plugin={plugin} />
			)}
			<details className="agent-client-a2ui-action-details">
				<summary>{payloadSummary}</summary>
				<pre className="agent-client-a2ui-action-envelope">
					{view.body}
				</pre>
			</details>
			{after.length > 0 && <TextWithMentions text={after} plugin={plugin} />}
		</div>
	);
}

// ---------------------------------------------------------------------------
// ContentBlock (internal helper, formerly MessageContentRenderer)
// ---------------------------------------------------------------------------

interface ContentBlockProps {
	content: MessageContent;
	/** The message's ID: a §8 working row's key for its Stop (b3). */
	messageId?: string;
	plugin: AgentClientPlugin;
	messageRole?: Role;
	terminalClient?: AcpClient;
	/** a2ui wiring (optional — absent for consumers without the feature). */
	a2ui?: A2uiBubbleContext;
	/** The assistant turn containing this content is still streaming. */
	a2uiIsStreamingTurn?: boolean;
	/** This message's index in the transcript (for the definition registry). */
	a2uiMessageIndex?: number;
	/** Chat Timestamps: where a tool row's turn stands (tool bubbles only). */
	toolRunState?: ToolRunState;
	/** I422 §2: the time of the engine-started turn folded into this notify row. */
	foldedTurnAt?: number | null;
	/** Callback to approve a permission request */
	onApprovePermission?: (
		requestId: string,
		optionId: string,
	choice?: PermissionScopeChoice,
) => Promise<void>;
}

/**
 * b3 §8: what the panel tells a working row. `stopFor` returns the row's
 * Stop while the connection still offers it (until that turn's `turn_end`),
 * or null. `isLive` (I500) is true while the row's turn is still open on
 * this tab's process, Stop or not. `seq` changes whenever an answer may
 * have changed.
 */
export interface WorkingHerePorts {
	seq?: number;
	stopFor(rowId: string): { label: string; stop: () => void } | null;
	isLive(rowId: string): boolean;
}

export const WorkingHereContext = React.createContext<WorkingHerePorts | null>(null);

/**
 * I422 §3: the tab's session-name resolver for assistant text. Stable for
 * the tab's life (it reads the client and transcript through refs).
 */
export const SessionNameContext = React.createContext<ResolveSessionName | null>(null);

/**
 * I422 §1: what MessageList gives a folded notify row so opening it while
 * pinned keeps its header in view. Both functions are stable.
 */
export interface NotifyRowScrollPorts {
	isPinned(): boolean;
	jumpToElement(el: HTMLElement): void;
}

export const NotifyRowScrollContext = React.createContext<NotifyRowScrollPorts | null>(null);

type WorkingRowKey =
	| "chat.messages.sessionWorkingHere"
	| "chat.messages.sessionWasWorkingHere"
	| (typeof WORKING_ENDED_KEYS)[keyof typeof WORKING_ENDED_KEYS];

/**
 * I420 part 1 §4: "Session ‹name› is working…" with the name as a native
 * button styled as a link. The sentence comes from the same string with a
 * marker in the name's place, so word order follows each locale. I500: the
 * same for the row's other sentences (was working, and each way it ended).
 */
function WorkingHereText({
	textKey,
	label,
	onOpen,
}: {
	textKey: WorkingRowKey;
	label: string;
	onOpen: () => void;
}) {
	const marker = "\u0000";
	const parts = t(textKey, { name: marker }).split(marker);
	if (parts.length !== 2) {
		return (
			<span className="agent-client-system-row-text">
				{t(textKey, { name: label })}{" "}
				<button type="button" className="agent-client-system-row-link" onClick={onOpen}>
					{label}
				</button>
			</span>
		);
	}
	const [before, after] = parts;
	return (
		<span className="agent-client-system-row-text">
			{before}
			<button type="button" className="agent-client-system-row-link" onClick={onOpen}>
				{label}
			</button>
			{after}
		</span>
	);
}

/**
 * I500: which sentence a named working row shows. A working row says
 * "is working" while its turn is open on this process (or outside a live
 * panel, where nothing is known: the stored sentence), else "was working";
 * an ended row says how it ended. Null: show the stored `text` (an end this
 * build doesn't know).
 */
function workingRowKey(
	content: Extract<MessageContent, { type: "system_note" }>,
	messageId: string | undefined,
	ports: WorkingHerePorts | null,
	hasStop: boolean,
): WorkingRowKey | null {
	if (content.noteKind === "session_working_ended") {
		const ended = readWorkingEnd(content.workingEnded);
		return ended ? WORKING_ENDED_KEYS[ended] : null;
	}
	if (!ports || hasStop || (messageId && ports.isLive(messageId))) {
		return "chat.messages.sessionWorkingHere";
	}
	return "chat.messages.sessionWasWorkingHere";
}

/** A `system_note` row; a §8 working row adds its Stop while it lasts. */
function SystemNoteRow({
	content,
	messageId,
	plugin,
}: {
	content: Extract<MessageContent, { type: "system_note" }>;
	messageId?: string;
	plugin: AgentClientPlugin;
}) {
	const ports = React.useContext(WorkingHereContext);
	const helperPorts = React.useContext(HelperLinkContext);
	const openHelperId =
		content.noteKind === "helper_no_reply" &&
		typeof content.helperSessionId === "string" &&
		content.helperSessionId !== ""
			? content.helperSessionId
			: null;
	const stop =
		content.noteKind === "session_working_here" && messageId && ports
			? ports.stopFor(messageId)
			: null;
	// I420 part 1 §4: the working session's name opens that chat. Only a row
	// that stored its ID and label (rows saved before keep their text).
	const workingId =
		(content.noteKind === "session_working_here" ||
			content.noteKind === "session_working_ended") &&
		content.helperSessionId &&
		content.helperLabel
			? content.helperSessionId
			: null;
	const textKey = workingRowKey(content, messageId, ports, stop !== null);
	return (
		<>
			{workingId && content.helperLabel && textKey ? (
				<WorkingHereText
					textKey={textKey}
					label={content.helperLabel}
					onOpen={() =>
						helperPorts?.revealOrOpenSession
							? helperPorts.revealOrOpenSession(workingId)
							: revealSessionTab(plugin, workingId)
					}
				/>
			) : (
				<span className="agent-client-system-row-text">{content.text}</span>
			)}
			{stop && (
				<button
					type="button"
					className="agent-client-system-row-stop"
					aria-label={t("chat.helperTray.stopNamed", { title: stop.label })}
					onClick={stop.stop}
				>
					{t("chat.helperTray.stop")}
				</button>
			)}
			{openHelperId && helperPorts && (
				<OpenHelperButton ports={helperPorts} helperId={openHelperId} />
			)}
		</>
	);
}

function ContentBlock({
	content,
	messageId,
	plugin,
	messageRole,
	terminalClient,
	onApprovePermission,
	a2ui,
	a2uiIsStreamingTurn,
	a2uiMessageIndex,
	toolRunState,
	foldedTurnAt,
}: ContentBlockProps) {
	const resolveSessionName = React.useContext(SessionNameContext) ?? undefined;
	const helperLinks = React.useContext(HelperLinkContext);
	switch (content.type) {
		case "text":
			// User messages: render with mention support (a2ui action fences
			// display compactly but never activate — T08).
			if (messageRole === "user") {
				if (a2ui !== undefined) {
					return (
						<UserTextWithActions
							text={content.text}
							plugin={plugin}
						/>
					);
				}
				return <TextWithMentions text={content.text} plugin={plugin} />;
			}
			// Assistant messages: markdown, with a2ui fences mounted as
			// sibling surface hosts when the feature is wired (D11).
			if (a2ui !== undefined) {
				return (
					<AssistantTextWithSurfaces
						text={content.text}
						plugin={plugin}
						a2ui={a2ui}
						isStreamingTurn={a2uiIsStreamingTurn ?? false}
						messageIndex={a2uiMessageIndex ?? 0}
						resolveSessionName={resolveSessionName}
					/>
				);
			}
			return (
				<MarkdownRenderer
					text={content.text}
					plugin={plugin}
					resolveSessionName={resolveSessionName}
					revealOrOpenSession={helperLinks?.revealOrOpenSession}
				/>
			);

		case "text_with_context":
			// User messages with auto-mention context
			return (
				<TextWithMentions
					text={content.text}
					autoMentionContext={content.autoMentionContext}
					plugin={plugin}
				/>
			);

		case "agent_thought":
			return <CollapsibleThought text={content.text} plugin={plugin} />;

		case "tool_call":
			return (
				<ToolCallBlock
					content={content}
					plugin={plugin}
					terminalClient={terminalClient}
					onApprovePermission={onApprovePermission}
					toolRunState={toolRunState}
				/>
			);

		case "plan": {
			const showEmojis = plugin.settings.displaySettings.showEmojis;
			return (
				<div className="agent-client-message-plan">
					<div className="agent-client-message-plan-title">
						{showEmojis && (
							<LucideIcon
								name="list-checks"
								className="agent-client-message-plan-label-icon"
							/>
						)}
						Plan
					</div>
					{content.entries.map((entry, idx) => (
						<div
							key={idx}
							className={`agent-client-message-plan-entry agent-client-plan-status-${entry.status}`}
						>
							{showEmojis && (
								<span
									className={`agent-client-message-plan-entry-icon agent-client-status-${entry.status}`}
								>
									<LucideIcon
										name={
											entry.status === "completed"
												? "check"
												: entry.status === "in_progress"
													? "loader"
													: "circle"
										}
									/>
								</span>
							)}{" "}
							{entry.content}
						</div>
					))}
				</div>
			);
		}

		case "terminal":
			return (
				<TerminalBlock
					terminalId={content.terminalId}
					terminalClient={terminalClient || null}
				/>
			);

		case "image":
			return (
				<div className="agent-client-message-image">
					<img
						src={`data:${content.mimeType};base64,${content.data}`}
						alt={t("chat.messages.attachedImage")}
						className="agent-client-message-image-thumbnail"
					/>
				</div>
			);

		case "resource_link":
			return (
				<div className="agent-client-message-resource-link">
					<span
						className="agent-client-message-resource-link-icon"
						ref={(el) => {
							if (el) setIcon(el, "file");
						}}
					/>
					<span className="agent-client-message-resource-link-name">
						{content.name}
					</span>
				</div>
			);

		case "system_note":
			// A row the plugin wrote (§11): shown as stored.
			return <SystemNoteRow content={content} messageId={messageId} plugin={plugin} />;

		case "session_notification":
			// A message from another session (§4). The engine's severity is
			// kept in the record but not shown: Kiro marks a routine task
			// hand-off "warning". Its text renders as
			// markdown and never as a2ui surfaces: only assistant text is
			// split into surfaces, and buttons answer this tab's own agent.
			return (
				<NotifyRow
					plugin={plugin}
					content={content}
					foldedTurnAt={foldedTurnAt ?? null}
				/>
			);

		default:
			return <span>{t("chat.messages.unsupportedContent")}</span>;
	}
}

/** "Message from ‹sender›" around the sender node (§4, I422 §1, I433). */
function NotifyFrom({
	sender,
	direction,
}: {
	sender: React.ReactNode;
	direction?: "from" | "to" | "other";
}) {
	// [[Claude Code Helpers]] §4: a message this session sent, or one from a
	// session that isn't known here.
	if (direction === "other") {
		return (
			<span className="agent-client-system-notify-from">
				{t("chat.messages.messageFromOther")}
			</span>
		);
	}
	const MARK = "\u0000";
	const [before, after = ""] = (
		direction === "to"
			? t("chat.messages.messageTo", { recipient: MARK })
			: t("chat.messages.messageFrom", { sender: MARK })
	).split(MARK);
	return (
		<span className="agent-client-system-notify-from">
			{before}
			{sender}
			{after}
		</span>
	);
}

/**
 * I433: the sender's name. While a tab holds the sender, or (I420 part 1
 * §4) a saved record can open it, it is a native button styled as a link
 * that reveals or opens that chat; otherwise plain semibold
 * text. No aria-label, so the visible name stays the toggle's name too; the
 * action is named through `aria-describedby`.
 */
function NotifySender({
	plugin,
	sessionId,
	senderLabel,
	linked,
	describedById,
}: {
	plugin: AgentClientPlugin;
	sessionId: string | null;
	senderLabel: string;
	linked: boolean;
	describedById: string;
}) {
	const helperLinks = React.useContext(HelperLinkContext);
	if (!sessionId || !linked) {
		return <span className="agent-client-system-notify-sender">{senderLabel}</span>;
	}
	return (
		<button
			type="button"
			className="agent-client-notify-row-sender-link"
			aria-describedby={describedById}
			onClick={() =>
				helperLinks?.revealOrOpenSession
					? helperLinks.revealOrOpenSession(sessionId)
					: revealSessionTab(plugin, sessionId)
			}
		>
			{senderLabel}
		</button>
	);
}

/** I422 §2: the folded anchor's time, with "Kiro started a turn at ‹time›". */
function NotifyTurnTime({ at }: { at: number }) {
	const day = useSyncExternalStore(localDayStore.subscribe, localDayStore.getSnapshot);
	const clock = formatStampTime(at, day);
	const label = t("chat.messages.engineTurnAt", { time: clock });
	const ref = useCallback(
		(el: HTMLSpanElement | null) => {
			if (el) setTooltip(el, label);
		},
		[label],
	);
	return (
		<span ref={ref} className="agent-client-notify-row-time" aria-label={label}>
			{clock}
		</span>
	);
}

/**
 * I422 §1: a message from another session, folded like the Thinking row.
 * A toggle (chevron, sender, one-line excerpt) opens the muted body under a
 * left rule; a one-paragraph message shows in full as a plain row. The time
 * of a turn that starts right after the message folds in at the right (§2). The
 * sender's name links to its chat while a tab holds it (I433) or a saved
 * record can open it (I420). The toggle is a
 * button stretched behind the text, because the link can't sit inside it.
 * Starts folded; nothing is saved.
 */
function NotifyRow({
	plugin,
	content,
	foldedTurnAt,
}: {
	plugin: AgentClientPlugin;
	content: Extract<MessageContent, { type: "session_notification" }>;
	foldedTurnAt: number | null;
}) {
	const [open, setOpen] = useState(false);
	const bodyId = useId();
	const textId = useId();
	const describeId = useId();
	const rowRef = useRef<HTMLDivElement>(null);
	const scroll = React.useContext(NotifyRowScrollContext);
	const { excerpt, hasMore } = deriveNotifyExcerpt(content.text);
	const hasText = content.text.trim().length > 0;
	const senderId = content.callerSessionId;
	const held = useSessionHeld(plugin, senderId ?? "");
	const helperLinks = React.useContext(HelperLinkContext);
	// I420 part 1 §4: a closed sender with a saved record links too, and
	// the click opens it (joining the process that keeps it). Re-read on
	// settings changes, so a deleted record stops linking.
	const saved = useSessionSaved(helperLinks, senderId ?? "");
	const linked = senderId !== null && senderId !== "" && (held || saved);
	// Opening while pinned: hold the header in view instead of letting the
	// pin push it off the top as the body renders in (read when it renders).
	const onBodyRendered = useCallback(() => {
		const row = rowRef.current;
		if (row && scroll?.isPinned()) scroll.jumpToElement(row);
	}, [scroll]);
	const chevronRef = useCallback(
		(el: HTMLSpanElement | null) => {
			if (el) setIcon(el, open ? "chevron-down" : "chevron-right");
		},
		[open],
	);
	const sender = (
		<NotifySender
			plugin={plugin}
			sessionId={senderId}
			senderLabel={content.senderLabel}
			linked={linked}
			describedById={describeId}
		/>
	);
	const description = linked ? (
		<span id={describeId} className="agent-client-visually-hidden">
			{t("chat.messages.openSenderTab", { sender: content.senderLabel })}
		</span>
	) : null;
	return (
		<div ref={rowRef} className="agent-client-system-notify agent-client-notify-row">
			<div className="agent-client-system-notify-head agent-client-notify-row-head">
				{hasMore ? (
					<div className="agent-client-notify-row-main">
						<button
							type="button"
							className="agent-client-notify-row-toggle"
							aria-expanded={open}
							aria-controls={open ? bodyId : undefined}
							aria-labelledby={textId}
							onClick={() => setOpen((v) => !v)}
						/>
						<div className="agent-client-notify-row-layer">
							<span
								ref={chevronRef}
								className="agent-client-notify-row-chevron"
								aria-hidden="true"
							/>
							<div id={textId} className="agent-client-notify-row-text">
								<div>
									<NotifyFrom sender={sender} direction={content.direction} />
								</div>
								{!open && excerpt && (
									<div className="agent-client-notify-row-excerpt">{excerpt}</div>
								)}
							</div>
						</div>
						{description}
					</div>
				) : (
					<span className="agent-client-notify-row-text">
						<NotifyFrom sender={sender} direction={content.direction} />
						{description}
					</span>
				)}
				{foldedTurnAt !== null && <NotifyTurnTime at={foldedTurnAt} />}
			</div>
			{hasMore && open && (
				<div id={bodyId} className="agent-client-notify-row-body">
					<MarkdownRenderer
						text={content.text}
						plugin={plugin}
						onRendered={onBodyRendered}
					/>
				</div>
			)}
			{!hasMore && hasText && (
				<div className="agent-client-notify-row-plain">
					<MarkdownRenderer text={content.text} plugin={plugin} />
				</div>
			)}
		</div>
	);
}

// ---------------------------------------------------------------------------
// MessageBubble (exported, formerly MessageRenderer)
// ---------------------------------------------------------------------------

export interface MessageBubbleProps {
	message: ChatMessage;
	plugin: AgentClientPlugin;
	terminalClient?: AcpClient;
	/** Callback to approve a permission request */
	onApprovePermission?: (
		requestId: string,
		optionId: string,
	choice?: PermissionScopeChoice,
) => Promise<void>;
	/** a2ui wiring (optional — absent renders fences as plain markdown). */
	a2ui?: A2uiBubbleContext;
	/** The assistant turn this message belongs to is still streaming. */
	a2uiIsStreamingTurn?: boolean;
	/** This message's index in the transcript (for the definition registry). */
	a2uiMessageIndex?: number;
	/**
	 * Chat Timestamps: where this message's tool rows stand (`"live"`, its
	 * prompt's end kind, or unknown). MessageList passes it only to bubbles
	 * that hold a tool call, so text bubbles never re-render for it.
	 */
	toolRunState?: ToolRunState;
	/** I422 §2: a notify row's folded anchor time (the anchor is the next message). */
	foldedTurnAt?: number | null;
	/** I422 §2: this anchor folds into the notify row before it; it renders nothing. */
	folded?: boolean;
}

/**
 * Extract plain text from message contents for clipboard copy.
 */
function extractTextContent(contents: MessageContent[]): string {
	return contents
		.filter((c) => c.type === "text" || c.type === "text_with_context")
		.map((c) => ("text" in c ? c.text : ""))
		.join("\n");
}

function isTime(v: unknown): v is number {
	return typeof v === "number" && Number.isFinite(v);
}

/**
 * When an agent message's text began to arrive, for its hover row
 * (Decision 11). Agent text merges into one item per message, so this is the
 * first text item's arrival time. Null when unknown (replayed history, a chat
 * saved before this feature) or for a prompt, which shows its send time instead.
 */
function hoverTimeOf(message: ChatMessage): number | null {
	if (message.role !== "assistant") return null;
	const item = message.content.find((c) => c.type === "text");
	return item && isTime(item.arrivedAt) ? item.arrivedAt : null;
}

/** A gap stamp's time: set when the item arrived after a long silence (Decision 5). */
function gapTimeOf(item: MessageContent): number | null {
	return item.gapBefore === true && isTime(item.arrivedAt) ? item.arrivedAt : null;
}

/**
 * Copy button that shows a check icon briefly after copying.
 * Uses callback ref for Obsidian's setIcon DOM manipulation.
 */
function CopyButton({ contents }: { contents: MessageContent[] }) {
	const [copied, setCopied] = useState(false);

	const handleCopy = useCallback(() => {
		const text = extractTextContent(contents);
		if (!text) return;
		void navigator.clipboard
			.writeText(text)
			.then(() => {
				setCopied(true);
				window.setTimeout(() => setCopied(false), 2000);
			})
			.catch(() => {});
	}, [contents]);

	const iconRef = useCallback(
		(el: HTMLButtonElement | null) => {
			if (el) setIcon(el, copied ? "check" : "copy");
		},
		[copied],
	);

	return (
		<button
			className="clickable-icon agent-client-message-action-button"
			onClick={handleCopy}
			aria-label={t("chat.messages.copyMessage")}
			ref={iconRef}
		/>
	);
}

/**
 * Group consecutive image/resource_link contents together for horizontal display.
 * Non-attachment contents are wrapped individually.
 */
function groupContent(
	contents: MessageContent[],
): Array<
	| { type: "attachments"; items: MessageContent[] }
	| { type: "single"; item: MessageContent }
> {
	const groups: Array<
		| { type: "attachments"; items: MessageContent[] }
		| { type: "single"; item: MessageContent }
	> = [];

	let currentAttachmentGroup: MessageContent[] = [];

	for (const content of contents) {
		if (content.type === "image" || content.type === "resource_link") {
			currentAttachmentGroup.push(content);
		} else {
			// Flush any pending attachment group
			if (currentAttachmentGroup.length > 0) {
				groups.push({
					type: "attachments",
					items: currentAttachmentGroup,
				});
				currentAttachmentGroup = [];
			}
			groups.push({ type: "single", item: content });
		}
	}

	// Flush remaining attachments
	if (currentAttachmentGroup.length > 0) {
		groups.push({ type: "attachments", items: currentAttachmentGroup });
	}

	return groups;
}

export const MessageBubble = React.memo(function MessageBubble({
	message,
	plugin,
	terminalClient,
	onApprovePermission,
	a2ui,
	a2uiIsStreamingTurn,
	a2uiMessageIndex,
	toolRunState,
	foldedTurnAt,
	folded,
}: MessageBubbleProps) {
	// I422 §2: a folded anchor is shown by the notify row above it.
	if (folded) return null;
	const groups = groupContent(message.content);

	// I179 — publish the A2UI action condition as a class so the A2UI-I04
	// alignment rule can key off it instead of a CSS `:has` pseudo-class
	// (flagged by Obsidian's plugin review for broad selector invalidation).
	// This reproduces exactly what the old selector matched: a user bubble in
	// which some text block actually renders the compact action body — which
	// requires the a2ui feature to be wired, same as the rendering path below.
	const isA2uiActionMessage =
		message.role === "user" &&
		a2ui !== undefined &&
		message.content.some(
			(content) =>
				content.type === "text" &&
				deriveA2uiActionMessageView(content.text) !== null,
		);

	const roleClass =
		message.role === "user"
			? "agent-client-message-user"
			: message.role === "system"
				? "agent-client-message-system"
				: "agent-client-message-assistant";

	// A turn prompt (a user message or the engine-turn anchor) shows its sent time.
	const sentAt = isTurnPrompt(message) && isTime(message.sentAt) ? message.sentAt : null;
	const hoverTime = hoverTimeOf(message);

	return (
		<>
		<div
			className={`agent-client-message-renderer ${roleClass}${
				isA2uiActionMessage ? " agent-client-message-a2ui-action" : ""
			}`}
		>
			{groups.map((group, idx) => {
				if (group.type === "attachments") {
					// Render attachments (images + resource_links) in horizontal strip
					return (
						<div
							key={idx}
							className="agent-client-message-images-strip"
						>
							{group.items.map((content, imgIdx) => (
								<ContentBlock
									key={imgIdx}
									content={content}
									messageId={message.id}
									plugin={plugin}
									messageRole={message.role}
									terminalClient={terminalClient}
									onApprovePermission={onApprovePermission}
									a2ui={a2ui}
									a2uiIsStreamingTurn={a2uiIsStreamingTurn}
									a2uiMessageIndex={a2uiMessageIndex}
									toolRunState={toolRunState}
								/>
							))}
						</div>
					);
				} else {
					// Render single non-image content. An assistant message's
					// non-empty text group is where "Jump to start of latest
					// reply" lands (MessageList's findReplyStartElement). A gap
					// stamp sits inside its item's group, so the jump shows it.
					const isReplyTextStart =
						message.role === "assistant" &&
						hasNonEmptyText([group.item]);
					const gapAt = message.role === "assistant" ? gapTimeOf(group.item) : null;
					return (
						<div
							key={idx}
							data-reply-text-start={
								isReplyTextStart ? "" : undefined
							}
						>
							{gapAt !== null && <TimeStamp at={gapAt} variant="gap" />}
							<ContentBlock
								content={group.item}
								messageId={message.id}
								plugin={plugin}
								messageRole={message.role}
								terminalClient={terminalClient}
								onApprovePermission={onApprovePermission}
								a2ui={a2ui}
								a2uiIsStreamingTurn={a2uiIsStreamingTurn}
								a2uiMessageIndex={a2uiMessageIndex}
								toolRunState={toolRunState}
								foldedTurnAt={foldedTurnAt}
							/>
						</div>
					);
				}
			})}
			{message.content.some(
				(c) =>
					(c.type === "text" || c.type === "text_with_context") &&
					c.text,
			) && (
				<div className="agent-client-message-actions">
					{hoverTime !== null && <TimeStamp at={hoverTime} variant="hover" />}
					<CopyButton contents={message.content} />
				</div>
			)}
		</div>
		{sentAt !== null && <TimeStamp at={sentAt} variant="prompt" />}
		</>
	);
});
