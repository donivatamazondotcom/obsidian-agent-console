/**
 * The Helpers tray ([[Agent-Spawned Sessions – b3 delta, helper tabs on
 * demand]] §12): one row per helper this tab's chat started, read from
 * the process that runs it (I501), with its state, a time, Stop and Review.
 * Shown in every chat tab except a helper's own, above the composer, while
 * the chat has a helper.
 *
 * The time is written only through refs: once after each render, then by
 * a one-second timer while the tab is active. The render never writes it,
 * so a tick re-renders nothing and keeps focus and tooltips.
 */
import * as React from "react";
import { setTooltip } from "obsidian";
import type { HelperRowFacts, HelperRowsSource, SavedSessionInfo } from "../types/session";
import { findSessionRecord } from "../utils/session-record-key";
import {
	deriveEarlierHelpers,
	earlierHelperRowView,
	deriveHelperRow,
	deriveTrayHeader,
	nextHelperRowChangeAt,
	visibleTrayRows,
	type HelperRowState,
	type HelperRowView,
} from "../resolvers/helper-tray";
import type { TabState } from "../types/tab";
import { t } from "../i18n";
import { formatDuration } from "../utils/time-format";
import { LucideIcon } from "./shared/IconButton";
import { stateIcon, stateIconClass } from "./tab-state-icon";

const { useEffect, useLayoutEffect, useMemo, useRef, useState } = React;

export type { HelperRowsSource };

export interface HelperTrayProps {
	source: HelperRowsSource;
	/**
	 * The saved records (ChatPanel's settings snapshot), for the title rule:
	 * a user rename names its row and a nested row's "Started by" (b3
	 * delta-2). Required, so a caller can't drop the rename by omission.
	 */
	savedSessions: readonly SavedSessionInfo[];
	/** The tab is the active one; the timer runs only then. */
	isActive: boolean;
	/** Open the helper's tab (§2), or switch to it. */
	onOpenHelper: (helperId: string) => void;
	/** Go to the helper's held request (§12 Review). */
	onReview: (helperId: string) => void;
	/** Stop the helper on the process that runs it (`cancelProcessHelper`). */
	onStop: (helperId: string) => void;
	/**
	 * b3 delta-3 §12: this tab's chat (bound or kept session ID, and its
	 * record ID). Its saved helpers that the process doesn't run show as
	 * "Not running here" rows.
	 */
	chatSessionId: string | null;
	chatRecordId: string | null;
	/** b3 delta-3 §12 Clear: hide an earlier helper's row until it links again. */
	onClear: (helperId: string) => void;
	/** Clock, for tests. */
	now?: () => number;
}

/** The tab-strip state each row state borrows its icon and class from. */
/** Row states with their own static, muted icon and class (no tab-strip state). */
const OWN_ICON: Partial<Record<HelperRowState, { name: string; className: string }>> = {
	not_running: { name: "circle-off", className: "agent-client-helper-tray-not-running" },
	// [[Claude Code Helpers]] §5: static, not the spinning `connecting` icon.
	unknown: { name: "circle-dashed", className: "agent-client-helper-tray-unknown" },
	idle: { name: "circle-dashed", className: "agent-client-helper-tray-idle" },
};

const ICON_STATE: Record<Exclude<HelperRowState, "not_running" | "unknown" | "idle">, TabState> = {
	approval: "permission",
	working: "busy",
	done: "doneUnseen",
	stopped: "stoppedUnseen",
	error: "failed",
	// I434: the tab strip's "stopped early" icon for the limits and a refusal,
	// and its normal-end icon for a reason the plugin doesn't name.
	output_limit: "stoppedUnseen",
	step_limit: "stoppedUnseen",
	refused: "stoppedUnseen",
	ended: "doneUnseen",
	no_turn: "connecting",
};

function stateWord(state: HelperRowState): string {
	switch (state) {
		case "approval":
			return t("chat.helperTray.state.approval");
		case "working":
			return t("chat.helperTray.state.working");
		case "done":
			return t("chat.helperTray.state.done");
		case "stopped":
			return t("chat.helperTray.state.stopped");
		case "error":
			return t("chat.helperTray.state.error");
		case "output_limit":
			return t("chat.helperTray.state.output_limit");
		case "step_limit":
			return t("chat.helperTray.state.step_limit");
		case "refused":
			return t("chat.helperTray.state.refused");
		case "ended":
			return t("chat.helperTray.state.ended");
		case "no_turn":
			return t("chat.helperTray.state.no_turn");
		case "not_running":
			return t("chat.helperTray.state.not_running");
		case "unknown":
			return t("chat.helperTray.state.unknown");
		case "idle":
			return t("chat.helperTray.state.idle");
	}
}

const TIMER_MS = 1000;
const HIGHLIGHT_MS = 1600;

function timeText(facts: HelperRowFacts, now: number): string {
	return formatDuration(deriveHelperRow(facts, now).elapsedMs, "minutes");
}

export function HelperTray({
	source,
	savedSessions,
	isActive,
	onOpenHelper,
	onReview,
	onStop,
	chatSessionId,
	chatRecordId,
	onClear,
	now = Date.now,
}: HelperTrayProps) {
	const [facts, setFacts] = useState<HelperRowFacts[]>(() => source.getHelperRows());
	const [collapsed, setCollapsed] = useState(false);
	const factsRef = useRef(facts);
	factsRef.current = facts;
	const nowRef = useRef(now);
	nowRef.current = now;
	const timeEls = useRef(new Map<string, HTMLSpanElement>());

	useEffect(() => {
		setFacts(source.getHelperRows());
		return source.onHelperRowsChange(() => setFacts(source.getHelperRows()));
	}, [source]);

	const writeTimes = React.useCallback(() => {
		const at = nowRef.current();
		for (const f of factsRef.current) {
			const el = timeEls.current.get(f.sessionId);
			if (el) el.textContent = timeText(f, at);
		}
	}, []);

	// After each render (a row or the collapse changed), outside the render.
	useLayoutEffect(() => {
		writeTimes();
	});

	// b3 delta-3 §12: the chat's earlier helpers. Memoized on string keys and
	// the records array's identity, so a streaming flush doesn't walk.
	const liveKey = facts.map((f) => f.sessionId).join("\n");
	const earlier = useMemo(
		() =>
			deriveEarlierHelpers({
				chatSessionId,
				chatRecordId,
				savedSessions,
				liveIds: liveKey ? liveKey.split("\n") : [],
			})
				.filter((h) => !h.hidden)
				.map((h) =>
					earlierHelperRowView(h, t("chat.helperTray.notRunningTooltip"), (parent) =>
						t("chat.helperSessions.startedBy", { parent }),
					),
				),
		[chatSessionId, chatRecordId, savedSessions, liveKey],
	);
	const trayRef = useRef<HTMLDivElement>(null);
	const clearRow = React.useCallback(
		(helperId: string) => {
			// Focus moves to the next row's title, else the previous, else the header.
			const root = trayRef.current;
			const titles = root
				? Array.from(root.querySelectorAll<HTMLButtonElement>(".agent-client-helper-tray-title"))
				: [];
			const idx = titles.findIndex((b) => b.dataset.helperId === helperId);
			const target =
				(idx >= 0 ? (titles[idx + 1] ?? titles[idx - 1]) : null) ??
				root?.querySelector<HTMLButtonElement>(".agent-client-helper-tray-header") ??
				null;
			target?.focus();
			onClear(helperId);
		},
		[onClear],
	);

	useEffect(() => {
		if (!isActive || facts.length === 0) return;
		const id = window.setInterval(writeTimes, TIMER_MS);
		return () => window.clearInterval(id);
	}, [isActive, facts.length, writeTimes]);

	// I497: an engine-only approval shows once it has been open
	// APPROVAL_SHOW_DELAY_MS; re-render then, as no new facts will arrive.
	// A timeout that fires early runs this again for the rest of the wait.
	const [dueTick, setDueTick] = useState(0);
	useEffect(() => {
		if (!isActive) return;
		const at = nowRef.current();
		const due = nextHelperRowChangeAt(facts, at);
		if (due === null) return;
		const id = window.setTimeout(() => setDueTick((n) => n + 1), due - at);
		return () => window.clearTimeout(id);
	}, [facts, isActive, dueTick]);

	if (facts.length === 0 && earlier.length === 0) return null;

	const at = now();
	const recordOf = (id: string | undefined) =>
		id ? (findSessionRecord(savedSessions, { by: "sessionId", id }) ?? null) : null;
	const rows = facts.map((f) =>
		deriveHelperRow(f, at, {
			self: recordOf(f.sessionId),
			startedBy: recordOf(f.startedBy?.sessionId),
		}),
	);
	const header = deriveTrayHeader(rows);
	const shown = visibleTrayRows(rows, collapsed);
	const shownEarlier = collapsed ? [] : earlier;

	const counts: string[] = [];
	if (header.working > 0) counts.push(t("chat.helperTray.working", { count: header.working }));
	if (header.approval > 0) {
		counts.push(
			header.approval === 1
				? t("chat.helperTray.needApproval_one")
				: t("chat.helperTray.needApproval_other", { count: header.approval }),
		);
	}
	if (counts.length === 0) counts.push(t("chat.helperTray.noneWorking"));

	return (
		<div
			ref={trayRef}
			className="agent-client-helper-tray"
			role="region"
			aria-label={t("chat.helperTray.label")}
		>
			<button
				type="button"
				className="agent-client-helper-tray-header"
				aria-expanded={!collapsed}
				onClick={() => setCollapsed((c) => !c)}
			>
				<span className="agent-client-helper-tray-heading">
					{t("chat.helperTray.label")}
				</span>
				{counts.map((text, i) => (
					<React.Fragment key={i}>
						{i > 0 && (
							<span className="agent-client-helper-tray-sep" aria-hidden="true">
								·
							</span>
						)}
						<span className="agent-client-helper-tray-count">{text}</span>
					</React.Fragment>
				))}
				<LucideIcon
					name={collapsed ? "chevron-right" : "chevron-down"}
					className="agent-client-helper-tray-chevron"
					decorative
				/>
			</button>
			{/* The counts change as helpers start, ask and finish: announce them. */}
			<span className="agent-client-visually-hidden" role="status">
				{counts.join(", ")}
			</span>
			{(shown.length > 0 || shownEarlier.length > 0) && (
				<div className="agent-client-helper-tray-rows">
					{[...shownEarlier, ...shown].map((row) => (
						<HelperTrayRow
							key={row.sessionId}
							row={row}
							timeRef={(el) => {
								if (el) timeEls.current.set(row.sessionId, el);
								else timeEls.current.delete(row.sessionId);
							}}
							onOpenHelper={onOpenHelper}
							onReview={onReview}
							onStop={onStop}
							onClear={clearRow}
						/>
					))}
				</div>
			)}
		</div>
	);
}

function HelperTrayRow({
	row,
	timeRef,
	onOpenHelper,
	onReview,
	onStop,
	onClear,
}: {
	row: HelperRowView;
	timeRef: (el: HTMLSpanElement | null) => void;
	onOpenHelper: (id: string) => void;
	onReview: (id: string) => void;
	onStop: (id: string) => void;
	onClear: (id: string) => void;
}) {
	const rowRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const el = rowRef.current;
		if (!el) return;
		if (row.tooltip) setTooltip(el, row.tooltip);
		else el.removeAttribute("aria-label");
	}, [row.tooltip]);
	// b3 delta-3: a "Not running here" row has its own muted icon and no time.
	const notRunning = row.state === "not_running";
	const own = OWN_ICON[row.state];
	const iconState = own
		? null
		: ICON_STATE[row.state as Exclude<HelperRowState, "not_running" | "unknown" | "idle">];
	return (
		<div ref={rowRef} className="agent-client-helper-tray-row">
			<LucideIcon
				name={iconState ? stateIcon(iconState) : (own?.name ?? "circle-off")}
				className={
					iconState
						? stateIconClass(iconState)
						: `agent-client-tab-state-icon ${own?.className ?? ""}`
				}
				decorative
			/>
			{row.openable === false ? (
				<span className="agent-client-helper-tray-title-text">{row.title}</span>
			) : (
				<button
					type="button"
					className="agent-client-helper-tray-title"
					data-helper-id={row.sessionId}
					onClick={() => onOpenHelper(row.sessionId)}
				>
					{row.title}
				</button>
			)}
			<span className="agent-client-helper-tray-sep" aria-hidden="true">
				·
			</span>
			<span className="agent-client-helper-tray-state">
				{stateWord(row.state)}
			</span>
			{!notRunning && (
				<>
					<span className="agent-client-helper-tray-sep" aria-hidden="true">
						·
					</span>
					<span ref={timeRef} className="agent-client-helper-tray-time" />
				</>
			)}
			{(row.canReview || row.canStop || row.canClear === true) && (
				<span className="agent-client-helper-tray-actions">
					{row.canReview && (
						<button
							type="button"
							className="agent-client-helper-tray-review mod-cta"
							aria-label={t("chat.helperTray.reviewNamed", { title: row.title })}
							onClick={() => onReview(row.sessionId)}
						>
							{t("chat.helperTray.review")}
						</button>
					)}
					{row.canStop && (
						<button
							type="button"
							className="agent-client-helper-tray-stop"
							aria-label={t("chat.helperTray.stopNamed", { title: row.title })}
							onClick={() => onStop(row.sessionId)}
						>
							{t("chat.helperTray.stop")}
						</button>
					)}
					{row.canClear === true && (
						<button
							type="button"
							className="agent-client-helper-tray-clear"
							aria-label={t("chat.helperTray.clearNamed", { title: row.title })}
							onClick={() => onClear(row.sessionId)}
						>
							{t("chat.helperTray.clear")}
						</button>
					)}
				</span>
			)}
		</div>
	);
}

/**
 * §12 Review in the message list: jump to the request row, focus its first
 * answer button (else its first button) and highlight it briefly. Returns
 * false when the row isn't rendered yet, so the caller tries again after
 * the next render.
 */
export function applyReviewTarget(
	content: ParentNode,
	toolCallId: string,
	jump: (el: HTMLElement) => void,
): boolean {
	let target: HTMLElement | null = null;
	for (const el of Array.from(content.querySelectorAll<HTMLElement>("[data-tool-call-id]"))) {
		if (el.dataset.toolCallId === toolCallId) {
			target = el;
			break;
		}
	}
	if (!target) return false;
	jump(target);
	const button =
		target.querySelector<HTMLButtonElement>(".agent-client-message-permission-request button") ??
		target.querySelector<HTMLButtonElement>("button");
	button?.focus({ preventScroll: true });
	const row = target;
	row.classList.add("agent-client-review-highlight");
	window.setTimeout(() => row.classList.remove("agent-client-review-highlight"), HIGHLIGHT_MS);
	return true;
}
