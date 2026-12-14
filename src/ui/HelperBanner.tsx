/**
 * The banner a helper tab's transcript starts with ([[Agent-Spawned
 * Sessions]] §2 Marking): who started it, that it shares the folder, and the
 * status the agent reported in its own words. The parent label is a native
 * button while the parent tab is open, plain text once it is gone.
 */
import * as React from "react";
import { t } from "../i18n";

export interface HelperBannerProps {
	parentLabel: string;
	/** The parent tab is open (read when the banner renders). */
	parentOpen: boolean;
	/** Switch to the parent tab; re-checks it, and says so when it closed. */
	onRevealParent: () => void;
	/** The roster status, as sent; display only. */
	reportedStatus: string | null;
}

export function HelperBanner({
	parentLabel,
	parentOpen,
	onRevealParent,
	reportedStatus,
}: HelperBannerProps) {
	const MARK = "\u0000";
	const [before, after = ""] = t("chat.helperSessions.startedBy", {
		parent: MARK,
	}).split(MARK);
	const status = reportedStatus?.trim() ? reportedStatus : null;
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
				{" · "}
				{t("chat.helperSessions.sameFolder")}
			</div>
			{status !== null && (
				// At most two lines; the full words in the tooltip (Obsidian
				// shows aria-label as the hover tooltip).
				<div
					className="agent-client-helper-banner-status agent-client-clamp-2"
					aria-label={t("chat.helperSessions.reportedStatus", { status })}
				>
					{t("chat.helperSessions.reportedStatus", { status })}
				</div>
			)}
		</div>
	);
}
