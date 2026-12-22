/**
 * The banner a helper tab's transcript starts with ([[Agent-Spawned
 * Sessions]] §2 Marking): who started it, that it shares the folder, and the
 * status the agent reported in its own words. The parent label is a native
 * button while the parent tab is open, plain text once it is gone.
 */
import * as React from "react";
import { setTooltip } from "obsidian";
import { t } from "../i18n";

export interface HelperBannerProps {
	parentLabel: string;
	/** The parent tab is open (read when the banner renders). */
	parentOpen: boolean;
	/** Switch to the parent tab; re-checks it, and says so when it closed. */
	onRevealParent: () => void;
	/** The roster status, as sent; display only. */
	reportedStatus: string | null;
	/**
	 * b3 §2 step 6: a request for this helper waits in the parent's approval
	 * area. Shows "Waiting for your approval in ‹parent›".
	 */
	waitingInParent?: boolean;
	/** Go to that request in the parent tab (the label button). */
	onReviewInParent?: () => void;
	/**
	 * [[Claude Code sub-agent tabs]] §4 Banner: the helper works in the
	 * parent's folder. False drops " · Works in the same folder…".
	 */
	sameFolder?: boolean;
}

export function HelperBanner({
	parentLabel,
	parentOpen,
	onRevealParent,
	reportedStatus,
	waitingInParent = false,
	onReviewInParent,
	sameFolder = true,
}: HelperBannerProps) {
	const MARK = "\u0000";
	const [before, after = ""] = t("chat.helperSessions.startedBy", {
		parent: MARK,
	}).split(MARK);
	const [waitBefore, waitAfter = ""] = t("chat.helperSessions.waitingInParent", {
		parent: MARK,
	}).split(MARK);
	const status = reportedStatus?.trim() ? reportedStatus : null;
	const statusText =
		status !== null ? t("chat.helperSessions.reportedStatus", { status }) : null;
	// At most two lines are shown; the full words go in Obsidian's tooltip.
	const statusRef = React.useRef<HTMLDivElement>(null);
	React.useEffect(() => {
		if (statusRef.current && statusText !== null)
			setTooltip(statusRef.current, statusText);
	}, [statusText]);
	return (
		<div className="agent-client-helper-banner" role="note">
			<div className="agent-client-helper-banner-line">
				{before}
				{parentOpen ? (
					<button
						type="button"
						className="agent-client-helper-banner-parent"
						onClick={onRevealParent}
					>
						{parentLabel}
					</button>
				) : (
					<span className="agent-client-helper-banner-parent-text">
						{parentLabel}
					</span>
				)}
				{after}
				{sameFolder && (
					<>
						<span aria-hidden="true">{" · "}</span>
						{t("chat.helperSessions.sameFolder")}
					</>
				)}
			</div>
			{waitingInParent && (
				<div className="agent-client-helper-banner-line" role="status">
					{waitBefore}
					<button
						type="button"
						className="agent-client-helper-banner-parent"
						onClick={() => onReviewInParent?.()}
					>
						{parentLabel}
					</button>
					{waitAfter}
				</div>
			)}
			{statusText !== null && (
				<div
					ref={statusRef}
					className="agent-client-helper-banner-status agent-client-clamp-2"
				>
					{statusText}
				</div>
			)}
		</div>
	);
}
