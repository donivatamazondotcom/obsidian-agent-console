import type { PermissionScopeChoice } from "../types/chat";
import * as React from "react";
const { useState, useMemo, useCallback, useSyncExternalStore, memo } = React;
import { FileSystemAdapter } from "obsidian";
import type { MessageContent } from "../types/chat";
import type { AcpClient } from "../acp/acp-client";
import type AgentClientPlugin from "../plugin";
import { TerminalBlock } from "./TerminalBlock";
import { PermissionBanner, type KiroAskHint } from "./PermissionBanner";
import { KiroAskHintContext } from "./kiro-ask-hint-context";
import { LucideIcon } from "./shared/IconButton";
import { toRelativePath } from "../utils/paths";
import {
	countLines,
	formatRawPayload,
	hasRenderableContent,
	rawOutputRepeatsContent,
	resultBlocks,
} from "../utils/toolCallSummary";
import { ToolResultContent } from "./ToolResultContent";
import {
	computeDiffLines,
	isNewFile,
	type DiffLine,
} from "../utils/toolCallDiff";
import { McpAuthBanner } from "./McpAuthBanner";
import { deriveAskedByAnswer, readHelperLink, type AskedByAnswer } from "../resolvers/helper-tab";
import { t } from "../i18n";
import {
	deriveToolRowTime,
	type ToolRowTime,
	type ToolRunState,
} from "../resolvers/turn-activity";
import { deriveStampDateScope } from "../resolvers/stamp-date-scope";
import { localDayStore } from "../services/local-day-store";
import type { DaySnapshot } from "../types/chat-time";
import { formatDuration } from "../utils/time-format";
import { formatStampRange, formatStampTime } from "./TimeStamp";
import { useTurnActivitySlice } from "./turn-activity-context";
import { useHelperTitle } from "./helper-link-ports";
import {
	deriveSendTargetHint,
	parseSendTargetHintKey,
	readSendRefusalTarget,
	sendTargetHintKey,
} from "../resolvers/chat-id-mentions";
import type { SavedSessionInfo } from "../types/session";
// import { MarkdownRenderer } from "./shared/MarkdownRenderer";

// Re-exported so existing importers (e.g. the I78 word-diff test) keep their
// `../ToolCallBlock` import path after computeDiffLines moved to utils.
export { computeDiffLines };

interface ToolCallBlockProps {
	content: Extract<MessageContent, { type: "tool_call" }>;
	plugin: AgentClientPlugin;
	terminalClient?: AcpClient;
	/** Callback to approve a permission request */
	onApprovePermission?: (
		requestId: string,
		optionId: string,
	choice?: PermissionScopeChoice,
) => Promise<void>;
	/**
	 * Chat Timestamps: where this row's turn stands (`"live"`, its prompt's
	 * end kind, or unknown). Changes once per turn end, only on tool rows.
	 */
	toolRunState?: ToolRunState;
}

/**
 * A running row's live text (Chat Timestamps PR 3), from the panel's
 * per-second ticker. The only part of a running row that re-renders on a
 * tick; shows nothing until the ticker has published this row.
 */
const RunningToolTime = memo(function RunningToolTime({ toolCallId }: { toolCallId: string }) {
	const select = useCallback(
		(s: { rows: Readonly<Record<string, string>> }) => s.rows[toolCallId] ?? null,
		[toolCallId],
	);
	const text = useTurnActivitySlice(select);
	if (text === null) return null;
	return (
		<span className="agent-client-tool-call-time" aria-hidden="true">
			{text}
		</span>
	);
});

/**
 * The date forms a row's label depends on, plus the zone: a row re-renders
 * on a day or zone change only when this key changes, so rows from earlier
 * days stay still at midnight.
 */
function rowDayKey(time: ToolRowTime, day: DaySnapshot): string {
	switch (time.kind) {
		case "finished":
			return `${deriveStampDateScope(time.startedAt, day.bounds)}|${deriveStampDateScope(time.endedAt, day.bounds)}|${day.zone ?? ""}`;
		case "running":
			return `${deriveStampDateScope(time.startedAt, day.bounds)}|${day.zone ?? ""}`;
		default:
			return "";
	}
}

function interruptedLabel(label: "stopped" | "openAtTurnEnd"): string {
	return label === "stopped" ? t("chat.toolCall.stopped") : t("chat.toolCall.openAtTurnEnd");
}

/** The row's time for screen readers and Obsidian's hover label. */
function rowTimeAria(time: ToolRowTime, day: DaySnapshot): string {
	switch (time.kind) {
		case "finished":
			return t(time.failed ? "chat.toolCall.ariaFailed" : "chat.toolCall.ariaRan", {
				duration: formatDuration(time.durationMs, "seconds"),
				range: formatStampRange(time.startedAt, time.endedAt, day),
			});
		case "running":
			return t("chat.toolCall.ariaRunningSince", { time: formatStampTime(time.startedAt, day) });
		case "interrupted":
			return time.durationMs === null
				? t("chat.toolCall.ariaInterruptedNoTime", { label: interruptedLabel(time.label) })
				: t("chat.toolCall.ariaInterrupted", {
						label: interruptedLabel(time.label),
						duration: formatDuration(time.durationMs, "seconds"),
					});
		case "none":
			return "";
	}
}

/** The row's visible time: static for a finished or closed row, the live leaf while it runs. */
function RowTime({ time, toolCallId }: { time: ToolRowTime; toolCallId: string }) {
	switch (time.kind) {
		case "running":
			return <RunningToolTime toolCallId={toolCallId} />;
		case "finished":
			return (
				<span className="agent-client-tool-call-time" aria-hidden="true">
					{formatDuration(time.durationMs, "seconds")}
				</span>
			);
		case "interrupted": {
			const label = interruptedLabel(time.label);
			return (
				<span className="agent-client-tool-call-time" aria-hidden="true">
					{time.durationMs === null
						? label
						: t("chat.toolCall.withDuration", {
								label,
								duration: formatDuration(time.durationMs, "seconds"),
							})}
				</span>
			);
		}
		case "none":
			return null;
	}
}

/**
 * b3 §13 and §1: what a tool call row needs from its panel to open a
 * helper and to name the helper that asked. Absent outside a chat panel,
 * so the link and the line don't render there.
 */
export interface HelperLinkPorts {
	/** Open the helper's tab (§2) or its saved record, or say it isn't saved. */
	openHelper(sessionId: string): void;
	/** The helper's title (deriveHelperTitle: a user rename, engine title, record title, else short ID). */
	helperTitle(sessionId: string): string;
	/** The saved records' change subscription that `helperTitle` reads (b3 delta-2). */
	subscribe: (listener: () => void) => () => void;
	/**
	 * I420 part 1 §4: reveal the tab holding a chat, else open its saved
	 * record (joining the process that keeps it), else say it isn't open.
	 * Optional: without it, rows fall back to `revealSessionTab`.
	 */
	revealOrOpenSession?: (sessionId: string) => void;
	/** I420 part 1 §4: a saved record exists, so `revealOrOpenSession` can open it. */
	canOpenSession?: (sessionId: string) => boolean;
	/** I512 §2: the saved chats, read only by a refused send's line. */
	savedChats?: () => readonly SavedSessionInfo[];
	/** I512 §2: a tab holds this session (a live chat with no record yet). */
	isHeldByTab?: (sessionId: string) => boolean;
}

export const HelperLinkContext = React.createContext<HelperLinkPorts | null>(null);

/** §13 "Open helper": its name follows the helper's title (b3 delta-2). */
export function OpenHelperButton({ ports, helperId }: { ports: HelperLinkPorts; helperId: string }) {
	const title = useHelperTitle(ports, helperId);
	return (
		<button
			type="button"
			className="agent-client-tool-call-open-helper"
			aria-label={t("chat.toolCall.openHelperNamed", { title })}
			onClick={(e) => {
				e.stopPropagation();
				ports.openHelper(helperId);
			}}
		>
			{t("chat.toolCall.openHelper")}
			<LucideIcon
				name="arrow-up-right"
				className="agent-client-tool-call-open-helper-icon"
				decorative
			/>
		</button>
	);
}

/** §1 "‹answer› · Runs in helper ‹title›", following renames (b3 delta-2). */
function RunsInHelperLine({
	ports,
	helperId,
	answer,
}: {
	ports: HelperLinkPorts;
	helperId: string;
	answer: AskedByAnswer;
}) {
	const title = useHelperTitle(ports, helperId);
	return (
		<div className="agent-client-tool-call-asked-by">
			{`${answerWord(answer)} · ${t("chat.toolCall.runsInHelper", { title })}`}
		</div>
	);
}

/**
 * I512 §2: under a send_message Kiro refused as not authorized, what Agent
 * Console knows about the target. Mounted only for refusal rows, so only
 * they read the saved records; follows record changes through a string
 * snapshot (holder changes alone don't re-derive it).
 */
function SendTargetHintLine({
	ports,
	call,
}: {
	ports: HelperLinkPorts;
	call: Extract<MessageContent, { type: "tool_call" }>;
}) {
	const savedChats = ports.savedChats;
	const snapshot = React.useCallback(
		() =>
			savedChats
				? sendTargetHintKey(deriveSendTargetHint(call, savedChats(), (id) => ports.isHeldByTab?.(id) ?? false))
				: "none",
		[savedChats, call, ports],
	);
	const key = React.useSyncExternalStore(ports.subscribe, snapshot, snapshot);
	const hint = parseSendTargetHintKey(key);
	if (hint.kind === "unknown") {
		return <div className="agent-client-tool-call-target-hint">{t("chat.toolCall.targetUnknown")}</div>;
	}
	if (hint.kind !== "chat-id") return null;
	const { title, sessionId } = hint;
	return (
		<div className="agent-client-tool-call-target-hint">
			{title
				? t("chat.toolCall.targetIsChatIdNamed", { title })
				: t("chat.toolCall.targetIsChatId")}{" "}
			<span className="agent-client-tool-call-target-hint-id" translate="no">{sessionId}</span>
		</div>
	);
}

function answerWord(answer: AskedByAnswer): string {
	switch (answer) {
		case "allowed":
			return t("chat.toolCall.answer.allowed");
		case "always_allowed":
			return t("chat.toolCall.answer.alwaysAllowed");
		case "denied":
			return t("chat.toolCall.answer.denied");
		case "cancelled":
			return t("chat.toolCall.answer.cancelled");
	}
}

export const ToolCallBlock = React.memo(function ToolCallBlock({
	content,
	plugin,
	terminalClient,
	onApprovePermission,
	toolRunState,
}: ToolCallBlockProps) {
	const {
		kind,
		title,
		status,
		permissionRequest,
		locations,
		rawInput,
		content: toolContent,
	} = content;

	// Local state for selected option (for immediate UI feedback)
	const [selectedOptionId, setSelectedOptionId] = useState<
		string | undefined
	>(permissionRequest?.selectedOptionId);

	// Update selectedOptionId when permissionRequest changes
	React.useEffect(() => {
		if (permissionRequest?.selectedOptionId !== selectedOptionId) {
			setSelectedOptionId(permissionRequest?.selectedOptionId);
		}
	}, [permissionRequest?.selectedOptionId]);

	// b3 §13 "Open helper" and §1 "Runs in helper ‹title›". Read before the
	// collapsed early return, like every hook here.
	const helperPorts = React.useContext(HelperLinkContext);
	// I544 P3: a Kiro tab's cards say why Kiro asks. A helper's ask shown
	// here (askedBy) is Kiro's when this tab is; a Claude Code sub-agent's
	// ask sits in a Claude Code tab and gets none.
	const kiroTab = React.useContext(KiroAskHintContext);
	const kiroHintStore = plugin.kiroAskHint;
	const turnApproval = content.kiroTurnApproval === true;
	const kiroHint = React.useMemo<KiroAskHint | undefined>(() => {
		if (!kiroTab?.isKiro || !kiroHintStore || turnApproval) return undefined;
		const variant = content.askedBy ? "helper" : kiroTab.onDefaultAgent ? "default" : "own";
		return { store: kiroHintStore, variant, ask: content.kiroAsk, autoAllowOn: kiroTab.autoAllowOn };
	}, [kiroTab, kiroHintStore, content.askedBy, content.kiroAsk, turnApproval]);
	const helperLinkId = helperPorts ? readHelperLink(content.rawOutput) : null;
	const askedByAnswer =
		helperPorts && content.askedBy ? deriveAskedByAnswer(permissionRequest) : null;
	const helperLinkEl =
		helperLinkId !== null && helperPorts ? (
			<OpenHelperButton ports={helperPorts} helperId={helperLinkId} />
		) : null;
	// I512 §2: the cheap pre-check reads only this row; the line (and its
	// records read) mounts for a refused send_message only.
	const targetHintEl =
		helperPorts?.savedChats && readSendRefusalTarget(content) !== null ? (
			<SendTargetHintLine ports={helperPorts} call={content} />
		) : null;
	const askedByEl =
		askedByAnswer !== null && content.askedBy && helperPorts ? (
			<RunsInHelperLine ports={helperPorts} helperId={content.askedBy} answer={askedByAnswer} />
		) : null;

	// Get vault path for relative path display
	const vaultPath = useMemo(() => {
		const adapter = plugin.app.vault.adapter;
		if (adapter instanceof FileSystemAdapter) {
			return adapter.getBasePath();
		}
		return "";
	}, [plugin]);

	// Get showEmojis setting
	const showEmojis = plugin.settings.displaySettings.showEmojis;

	// Get Lucide icon name based on tool kind
	const getKindIconName = (kind?: string): string => {
		switch (kind) {
			case "read":
				return "book-open";
			case "edit":
				return "pencil";
			case "delete":
				return "trash";
			case "move":
				return "folder-open";
			case "search":
				return "search";
			case "execute":
				return "square-terminal";
			case "think":
				return "message-circle-more";
			case "fetch":
				return "globe";
			case "switch_mode":
				return "arrow-left-right";
			default:
				return "hammer";
		}
	};

	// ============================================================
	// Compact tool-call render — the block is collapsed by default
	// to one summary row. Click expands to the full body. See
	// 04-initiatives/Agent Console/Agent Console Compact Tool Calls.md
	// for the full design (C3 lands the click-to-expand baseline; C4
	// adds status icon, C5 adds live preview line).
	// ============================================================

	// Pending permission requests force expansion — the user must be
	// able to see the PermissionBanner to act on the request.
	const hasPendingPermission =
		!!permissionRequest && !permissionRequest.selectedOptionId;

	// Failed tool calls do NOT auto-expand (CTC-I05). The collapsed summary row
	// flags failure with a status icon (Lucide `circle-x`, error-tinted, no
	// background pill, matching the tab bar's error icon), so the user can parse "this failed" at a glance and
	// choose to expand. On expand, the error is surfaced by RawPayloadBlock
	// (rawOutput). Only a pending permission forces expansion, because the user
	// must see the PermissionBanner to act on the request.
	const [isExpanded, setIsExpanded] = useState(hasPendingPermission);

	// If a pending permission shows up after initial render (e.g., during a
	// streaming tool call), open the block so the banner is actionable. Don't
	// auto-collapse it again after the user has interacted — manual state wins.
	const userHasToggledRef = React.useRef(false);
	React.useEffect(() => {
		if (hasPendingPermission && !isExpanded && !userHasToggledRef.current) {
			setIsExpanded(true);
		}
	}, [hasPendingPermission, isExpanded]);

	const toggleExpanded = () => {
		userHasToggledRef.current = true;
		setIsExpanded((prev) => !prev);
	};

	// I214: a drag-select over the header also fires a click on mouseup —
	// don't collapse the body the user is selecting from. Use the row's own
	// document (popout windows), not the focused window's.
	const handleHeaderClick = (event: React.MouseEvent<HTMLDivElement>) => {
		const selection = event.currentTarget.ownerDocument.getSelection();
		if (
			selection &&
			!selection.isCollapsed &&
			event.currentTarget.contains(selection.anchorNode)
		) {
			return;
		}
		toggleExpanded();
	};

	const lineCount = useMemo(() => countLines(content), [content]);
	// I459 C3: standard content blocks of the tool's result.
	const results = useMemo(() => resultBlocks(content), [content]);

	// I546 step 3: a waiting spawn approval, or a waiting card whose body is
	// only the raw payload, shows its buttons right under the header, so the
	// user doesn't scroll past the payload to answer. Diff and terminal cards
	// keep them under the content: the user reads an edit to the end first.
	// The place is fixed when the request arrives (design review r3 L4): a
	// body that later gains content must not move, and so remount, the
	// banner and lose a half-done scope step.
	const bannerPlaceRef = React.useRef<{ requestId: string; first: boolean } | null>(null);
	if (permissionRequest && bannerPlaceRef.current?.requestId !== permissionRequest.requestId) {
		bannerPlaceRef.current = {
			requestId: permissionRequest.requestId,
			first: !!content.spawnTask || (!hasRenderableContent(content) && results.length === 0),
		};
	}
	const bannerFirst = !!permissionRequest && bannerPlaceRef.current?.first === true;
	// The spawn task box shows the prompt; don't print it again in the raw input.
	const shownRawInput = useMemo(() => {
		if (!content.spawnTask || !rawInput || rawInput.prompt !== content.spawnTask.prompt) return rawInput;
		return Object.fromEntries(Object.entries(rawInput).filter(([key]) => key !== "prompt"));
	}, [content.spawnTask, rawInput]);

	// Chat Timestamps PR 3: the row's own time (Decision 12). The day store is
	// read through this row's date-form key, so a day or zone change
	// re-renders only rows whose label changes.
	const rowTime = deriveToolRowTime(content, toolRunState);
	// useSyncExternalStore compares the returned key, so a new function each
	// render is fine.
	const getDayKey = () => rowDayKey(rowTime, localDayStore.getSnapshot());
	useSyncExternalStore(localDayStore.subscribe, getDayKey, getDayKey);
	const timeAria = rowTimeAria(rowTime, localDayStore.getSnapshot());
	// A row its turn closed shows `circle-stop` whatever status came later.
	const statusIcon =
		rowTime.kind === "interrupted"
			? { name: "circle-stop", cls: "interrupted" }
			: status !== "completed"
				? { name: status === "failed" ? "circle-x" : "ellipsis", cls: status }
				: null;

	// Stable id for aria-controls so screen readers announce the
	// toggle as controlling a specific content region.
	const contentId = `agent-tool-call-content-${content.toolCallId}`;
	const ariaLabel = `${t("chat.toolCall.title")}${kind ? `: ${kind}` : ""}. ${title || ""}. ${
		isExpanded ? t("chat.toolCall.expanded") : t("chat.toolCall.collapsed")
	}${timeAria ? ` ${timeAria}` : ""}`;

	const bannerEl = permissionRequest ? (
		<PermissionBanner
			// I545: a new request on the same row starts fresh (no scope step,
			// no Back target).
			key={permissionRequest.requestId}
			permissionRequest={{
				...permissionRequest,
				selectedOptionId: selectedOptionId,
			}}
			onApprovePermission={onApprovePermission}
			onOptionSelected={setSelectedOptionId}
			kiroHint={kiroHint}
		/>
	) : null;

	if (!isExpanded) {
		const summary = (
				<button
					type="button"
					className={`agent-client-message-tool-call agent-client-message-tool-call-summary${
						helperLinkEl ? " agent-client-tool-call-has-link" : ""
					}`}
					data-tool-call-id={content.toolCallId}
					aria-expanded={false}
					aria-controls={contentId}
					aria-label={ariaLabel}
					onClick={toggleExpanded}
				>
				<LucideIcon
					name="chevron-right"
					className="agent-client-message-tool-call-summary-caret"
				/>
				{showEmojis && (
					<LucideIcon
						name={getKindIconName(kind)}
						className="agent-client-message-tool-call-icon"
					/>
				)}
				{statusIcon && (
					<LucideIcon
						name={statusIcon.name}
						className={`agent-client-message-tool-call-status-icon agent-client-status-${statusIcon.cls}`}
					/>
				)}
				<span className="agent-client-message-tool-call-summary-title">
					{title}
				</span>
				<span className="agent-client-message-tool-call-summary-lines">
					{lineCount > 0
						? t("chat.toolCall.lines", { count: lineCount })
						: ""}
				</span>
				<RowTime time={rowTime} toolCallId={content.toolCallId} />
				</button>
		);
		return (
			<>
				{helperLinkEl ? (
					<div className="agent-client-tool-call-row">
						{summary}
						{helperLinkEl}
					</div>
				) : (
					summary
				)}
				{askedByEl}
				{targetHintEl}
				<McpAuthBanner content={content} plugin={plugin} />
			</>
		);
	}

	return (
		// b3 §12 Review finds a request row by this key.
		<div
			className={`agent-client-message-tool-call${helperLinkEl ? " agent-client-tool-call-row" : ""}`}
			data-tool-call-id={content.toolCallId}
		>
			{/* Header */}
			<div
				className={`agent-client-message-tool-call-header agent-client-message-tool-call-header-clickable${
					helperLinkEl ? " agent-client-tool-call-has-link" : ""
				}`}
				onClick={handleHeaderClick}
				role="button"
				tabIndex={0}
				aria-expanded={true}
				aria-controls={contentId}
				aria-label={ariaLabel}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						toggleExpanded();
					}
				}}
			>
				<div className="agent-client-message-tool-call-title">
					<LucideIcon
						name="chevron-down"
						className="agent-client-message-tool-call-summary-caret"
					/>
					{showEmojis && (
						<LucideIcon
							name={getKindIconName(kind)}
							className="agent-client-message-tool-call-icon"
						/>
					)}
					<span className="agent-client-message-tool-call-title-text">
						{title}
					</span>
					{statusIcon && (
						<LucideIcon
							name={statusIcon.name}
							className={`agent-client-message-tool-call-status-icon agent-client-status-${statusIcon.cls}`}
						/>
					)}
					<RowTime time={rowTime} toolCallId={content.toolCallId} />
				</div>
				{kind === "execute" &&
					rawInput &&
					typeof rawInput.command === "string" && (
						<div className="agent-client-message-tool-call-command">
							<code>
								{rawInput.command}
								{Array.isArray(rawInput.args) &&
									rawInput.args.length > 0 &&
									` ${(rawInput.args as string[]).join(" ")}`}
							</code>
						</div>
					)}
				{locations && locations.length > 0 && (
					<div className="agent-client-message-tool-call-locations">
						{locations.map((loc, idx) => (
							<span
								key={idx}
								className="agent-client-message-tool-call-location"
							>
								{toRelativePath(loc.path, vaultPath)}
								{loc.line != null && `:${loc.line}`}
							</span>
						))}
					</div>
				)}
			</div>
			{helperLinkEl}
			{askedByEl}
			{targetHintEl}
			{bannerFirst && bannerEl}

			{/* Expanded body — aria-controls target */}
			<div id={contentId} role="region" aria-label={t("chat.toolCall.contentRegion", { title: title || t("chat.toolCall.title") })}>
			{/* Tool call content (diffs, terminal output, etc.) */}
			{toolContent &&
				toolContent.map((item, index) => {
					if (item.type === "terminal") {
						return (
							<TerminalBlock
								key={index}
								terminalId={item.terminalId}
								terminalClient={terminalClient || null}
							/>
						);
					}
					if (item.type === "diff") {
						return (
							<DiffRenderer
								key={index}
								diff={item}
								plugin={plugin}
							/>
						);
					}
					return null;
				})}

			{/* I549: a Kiro "Review changes" row shows each file it covers,
			    path above that file's diffs (variant B). */}
			{content.reviewFiles?.map((file, fileIdx) => (
				<React.Fragment key={`review-${fileIdx}`}>
					<div className="agent-client-tool-call-review-file">
						{toRelativePath(file.path, vaultPath)}
					</div>
					{file.diffs?.map((diff, diffIdx) => (
						<DiffRenderer key={diffIdx} diff={diff} plugin={plugin} />
					))}
				</React.Fragment>
			))}

			{/* I459 C3: the tool's result as standard content blocks
			    (text, image, audio, links, embedded resources). */}
			{results.length > 0 && (
				<ToolResultContent
					blocks={results}
					rawOutput={content.rawOutput}
					app={plugin.app}
					vaultPath={vaultPath}
				/>
			)}

			{/* Fallback for generic tool calls (no diff / terminal block):
			    surface the raw input/output payload so the expanded body is
			    never empty when the line-count badge promises content (I03).
			    With a text result, rawInput stays (the tool's arguments) and
			    rawOutput is left out when it only repeats that text. */}
			{!hasRenderableContent(content) && (
				<RawPayloadBlock
					rawInput={shownRawInput}
					rawOutput={
						rawOutputRepeatsContent(content)
							? undefined
							: content.rawOutput
					}
				/>
			)}

			{/* b3 §6 Spawn approval row: the helper's task. */}
			{permissionRequest && content.spawnTask && (
				<div className="agent-client-tool-call-spawn-task">
					<div className="agent-client-tool-call-spawn-task-label">
						{t("chat.toolCall.spawnTask")}
					</div>
					<div className="agent-client-tool-call-spawn-task-text">
						{content.spawnTask.prompt}
					</div>
					{(content.spawnTask.agent || content.spawnTask.model) && (
						<div className="agent-client-tool-call-spawn-task-meta">
							{[
								content.spawnTask.agent
									? t("chat.toolCall.spawnAgent", { agent: content.spawnTask.agent })
									: null,
								content.spawnTask.model
									? t("chat.toolCall.spawnModel", { model: content.spawnTask.model })
									: null,
							]
								.filter((s): s is string => s !== null)
								.join(" · ")}
						</div>
					)}
				</div>
			)}

			{/* Permission request section (after the body unless I546 placed it first) */}
			{!bannerFirst && bannerEl}
			</div>
			<McpAuthBanner content={content} plugin={plugin} />
		</div>
	);
});

// ============================================================
// Diff renderer component
// ============================================================
interface DiffRendererProps {
	diff: {
		type: "diff";
		path: string;
		oldText?: string | null;
		newText: string;
	};
	plugin: AgentClientPlugin;
}

/**
 * Represents a single line in a diff view.
 * (Type + computeDiffLines moved to `../utils/toolCallDiff`; see the re-export
 * near the top of this file for the I78 test's import path.)
 */

// Helper function to render word-level diffs
function renderWordDiff(
	wordDiff: { type: "added" | "removed" | "context"; value: string }[],
	lineType: "added" | "removed",
) {
	// Filter parts based on line type to avoid rendering null elements
	const filteredParts = wordDiff.filter((part) => {
		// For removed lines, skip added parts
		if (lineType === "removed" && part.type === "added") {
			return false;
		}
		// For added lines, skip removed parts
		if (lineType === "added" && part.type === "removed") {
			return false;
		}
		return true;
	});

	return (
		<>
			{filteredParts.map((part, partIdx) => {
				if (part.type === "added") {
					return (
						<span
							key={partIdx}
							className="agent-client-diff-word-added"
						>
							{part.value}
						</span>
					);
				} else if (part.type === "removed") {
					return (
						<span
							key={partIdx}
							className="agent-client-diff-word-removed"
						>
							{part.value}
						</span>
					);
				}
				return <span key={partIdx}>{part.value}</span>;
			})}
		</>
	);
}

// Number of context lines to show around changes

function DiffRenderer({ diff }: DiffRendererProps) {
	const diffLines = useMemo(
		() => computeDiffLines(diff),
		[diff.oldText, diff.newText],
	);

	const renderLine = (line: DiffLine, idx: number) => {
		const isHunkHeader =
			line.type === "context" && line.content.startsWith("@@");

		if (isHunkHeader) {
			return (
				<div key={idx} className="agent-client-diff-hunk-header">
					{line.content}
				</div>
			);
		}

		let lineClass = "agent-client-diff-line";

		if (line.type === "added") {
			lineClass += " agent-client-diff-line-added";
		} else if (line.type === "removed") {
			lineClass += " agent-client-diff-line-removed";
		} else {
			lineClass += " agent-client-diff-line-context";
		}

		// I549: − / + so a changed line doesn't depend on its red or green
		// background. Drawn by CSS from the attribute, so it is never copied.
		const marker =
			line.type === "added" ? "+" : line.type === "removed" ? "\u2212" : "";

		return (
			<div key={idx} className={lineClass} data-marker={marker}>
				<span className="agent-client-diff-line-content">
					{line.wordDiff &&
					(line.type === "added" || line.type === "removed")
						? renderWordDiff(line.wordDiff, line.type)
						: line.content}
				</span>
			</div>
		);
	};

	return (
		<div className="agent-client-tool-call-diff">
			{isNewFile(diff) ? (
				<div className="agent-client-diff-line-info">
					{t("chat.toolCall.newFile")}
				</div>
			) : null}
			<div className="agent-client-tool-call-diff-content">
				{diffLines.map((line, idx) => renderLine(line, idx))}
			</div>
		</div>
	);
}

// ============================================================
// Raw payload renderer — fallback for generic tool calls
// ============================================================
interface RawPayloadBlockProps {
	rawInput?: { [k: string]: unknown };
	rawOutput?: { [k: string]: unknown };
}

/**
 * Renders a generic tool call's raw input/output payload as pretty-printed
 * JSON. Used by the expanded body when there is no diff or terminal block to
 * show (e.g. an MCP tool or a subagent "spawn" call), so the body is never
 * empty while the summary badge advertises a line count (I03 phantom body).
 * The same `formatRawPayload` drives `countLines`, keeping badge and body in sync.
 */
function RawPayloadBlock({ rawInput, rawOutput }: RawPayloadBlockProps) {
	// This component only mounts when the tool call is expanded, so the full
	// JSON.stringify is paid on expand — not while collapsed (the badge uses the
	// cheap countJsonLines). Memoize per payload identity so re-renders while
	// expanded don't re-serialize.
	const input = useMemo(() => formatRawPayload(rawInput), [rawInput]);
	const output = useMemo(() => formatRawPayload(rawOutput), [rawOutput]);

	if (!input && !output) return null;

	return (
		<div className="agent-client-tool-call-raw-payload">
			{input && (
				<div className="agent-client-tool-call-raw-section">
					<div className="agent-client-tool-call-raw-label">
						{t("chat.toolCall.input")}
					</div>
					<pre className="agent-client-tool-call-raw-content">
						{input}
					</pre>
				</div>
			)}
			{output && (
				<div className="agent-client-tool-call-raw-section">
					<div className="agent-client-tool-call-raw-label">
						{t("chat.toolCall.output")}
					</div>
					<pre className="agent-client-tool-call-raw-content">
						{output}
					</pre>
				</div>
			)}
		</div>
	);
}
