/**
 * A chat tab's Helpers tray as ChatPanel renders it ([[I501 A chat that
 * joined another chat's process loses its Helpers list]]): the mount
 * decision and rows source from `useChatHelperTray`, Stop on the process
 * that runs the tab, and Review routed by `runHelperReview`. Kept out of
 * ChatPanel so tests render the shipped wiring.
 */
import * as React from "react";
import type { AcpClient } from "../acp/acp-client";
import type { HelperRequestLocation, SavedSessionInfo } from "../types/session";
import { useChatHelperTray, type ChatHelperTrayClient } from "../hooks/useChatHelperTray";
import { decideHelperReview, decideJoinedHelperReview } from "../resolvers/helper-tray";
import { t } from "../i18n";
import { HelperTray } from "./HelperTray";

export interface ChatHelperTrayProps {
	client: ChatHelperTrayClient & Pick<AcpClient, "cancelProcessHelper">;
	trayChatSessionId: string | null;
	recordId: string | null;
	savedSessions: readonly SavedSessionInfo[];
	getSnapshotSessions: () => readonly SavedSessionInfo[];
	isActive: boolean;
	onOpenHelper: (helperId: string) => void;
	onReview: (helperId: string) => void;
	onClear: (helperId: string) => void;
	now?: () => number;
}

export function ChatHelperTray(props: ChatHelperTrayProps) {
	const { client } = props;
	const tray = useChatHelperTray({
		client,
		trayChatSessionId: props.trayChatSessionId,
		recordId: props.recordId,
		savedSessions: props.savedSessions,
		getSnapshotSessions: props.getSnapshotSessions,
	});
	if (tray.mount === "none") return null;
	return (
		<HelperTray
			source={tray.source}
			savedSessions={props.savedSessions}
			chatSessionId={props.trayChatSessionId}
			chatRecordId={props.recordId}
			isActive={props.isActive}
			onOpenHelper={props.onOpenHelper}
			onReview={props.onReview}
			onStop={(id) => void client.cancelProcessHelper(id)}
			onClear={props.onClear}
			now={props.now}
		/>
	);
}

/** The tab that shows a held request, as `SessionHolder` exposes it. */
export interface ReviewHolder {
	reveal(): void;
	reviewHelperRequest?(helperId: string): void;
}

export interface HelperReviewPorts {
	/** Where the helper's held request is, on the process that runs this tab. */
	locate: (helperId: string) => HelperRequestLocation;
	/** This tab runs on another chat's process (§8 join), not as a helper. */
	joined: () => boolean;
	/** The process owner's tab for the helper, or null when none is open. */
	findOwnerTab: (helperId: string) => ReviewHolder | null;
	notify: (text: string) => void;
	scrollTo: (toolCallId: string) => void;
	openTab: (helperId: string) => void;
}

/**
 * b3 §12 Review, with I501's joined-tab branch: a request held in the
 * process owner's approval area renders in the owner's message list, so a
 * joined tab reveals that tab and reviews there.
 */
export function runHelperReview(helperId: string, ports: HelperReviewPorts): void {
	const review = decideJoinedHelperReview(
		decideHelperReview(ports.locate(helperId)),
		ports.joined(),
	);
	if (review.kind === "in_owner_tab") {
		const holder = ports.findOwnerTab(helperId);
		if (!holder) {
			ports.notify(t("notices.chatNotOpenInTab"));
			return;
		}
		holder.reveal();
		holder.reviewHelperRequest?.(helperId);
		return;
	}
	const action = review.action;
	if (action.kind === "scroll") {
		ports.scrollTo(action.toolCallId);
		if (action.ahead !== null) {
			ports.notify(
				action.ahead === 1
					? t("notices.helperApprovalsAhead_one")
					: t("notices.helperApprovalsAhead_other", { count: action.ahead }),
			);
		}
	} else if (action.kind === "open_tab") {
		ports.openTab(helperId);
	}
}
