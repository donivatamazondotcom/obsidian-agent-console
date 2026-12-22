/**
 * b3 delta-2 ("a user rename names the helper everywhere"): the ports a
 * chat panel gives its tool call rows (§13 "Open helper", §1 "Runs in
 * helper"), and the title rule over saved records that the panel also
 * hands to the §4 sender name and the tab-less approval line.
 *
 * The ports object is stable for a panel's client, so `HelperLinkContext`
 * never changes on a save and memoized tool call rows don't re-render.
 * Only rows with a helper link subscribe, through `useHelperTitle`, whose
 * string snapshot re-renders them only when that helper's title changes.
 */
import { useCallback, useSyncExternalStore } from "react";
import { Notice } from "obsidian";
import { t } from "../i18n";
import type { SavedSessionInfo } from "../types/session";
import { deriveChatName, deriveHelperTitle } from "../resolvers/helper-tray";
import { deriveSenderLabel, type SenderLabelLookups } from "../resolvers/helper-tab";
import { findSessionRecord } from "../utils/session-record-key";
import type { HelperLinkPorts } from "./ToolCallBlock";
import type { HelperParent, SessionHolder } from "../services/view-registry";
import { runLiveHelperOpen } from "./helper-open";

/** The settings store's saved records and change subscription. */
export interface SavedRecordsSource {
	getSavedSessions(): SavedSessionInfo[];
	subscribe(listener: () => void): () => void;
}

export interface HelperLinkPortDeps {
	settings: SavedRecordsSource;
	/** The helper's engine title on the panel's connection (the `acp/` port). */
	engineTitle(sessionId: string): string | null;
	/** Open the helper's tab (§2) or its saved record, or say it isn't saved. */
	openHelper(sessionId: string): void;
}

/** The title rule with the helper's saved record read at call time. */
export function createHelperTitleRule(
	settings: Pick<SavedRecordsSource, "getSavedSessions">,
): (sessionId: string, engineTitle: string | null) => string {
	return (sessionId, engineTitle) =>
		deriveHelperTitle({
			sessionId,
			engineTitle,
			record:
				findSessionRecord(settings.getSavedSessions(), { by: "sessionId", id: sessionId }) ??
				null,
		});
}

/** I430: the chat name rule (`deriveChatName`) with the record read at call time. */
export function createChatTitleRule(
	settings: Pick<SavedRecordsSource, "getSavedSessions">,
): (sessionId: string, engineTitle: string | null) => string {
	return (sessionId, engineTitle) =>
		deriveChatName({
			sessionId,
			engineTitle,
			record:
				findSessionRecord(settings.getSavedSessions(), { by: "sessionId", id: sessionId }) ??
				null,
		});
}

/** What a panel names other chats from. */
export interface PanelChatNameDeps {
	settings: Pick<SavedRecordsSource, "getSavedSessions">;
	/** The §1 holder lookup (the view registry). */
	viewRegistry: { findSessionHolder(id: string): { label: string } | null } | null | undefined;
	/** The panel's client, read at call time (the `acp/` port for engine titles). */
	client: () => { getSessionTitle?: (id: string) => string | null };
}

/**
 * I430: the one naming the panel uses wherever a row or link names another
 * chat (a notify row's sender, the working row and its Stop, the "now runs
 * in" and detach rows, session IDs in assistant text): the tab holding the
 * session, else the chat name rule over its saved record and engine title.
 */
export function createPanelChatNames(deps: PanelChatNameDeps): {
	senderLookups: SenderLabelLookups;
	titleRule: (sessionId: string) => string;
	nameOf: (sessionId: string) => string;
} {
	const rule = createChatTitleRule(deps.settings);
	const titleRule = (id: string) => {
		const client = deps.client();
		return rule(id, typeof client.getSessionTitle === "function" ? client.getSessionTitle(id) : null);
	};
	const senderLookups: SenderLabelLookups = {
		tabLabel: (id) => deps.viewRegistry?.findSessionHolder(id)?.label ?? null,
		engineTitle: titleRule,
	};
	return {
		senderLookups,
		titleRule,
		nameOf: (id) => deriveSenderLabel(id, senderLookups, t("chat.messages.unknownSender")),
	};
}

export function createHelperLinkPorts(deps: HelperLinkPortDeps): HelperLinkPorts {
	const rule = createHelperTitleRule(deps.settings);
	return {
		openHelper: (id) => deps.openHelper(id),
		helperTitle: (id) => rule(id, deps.engineTitle(id)),
		subscribe: (listener) => deps.settings.subscribe(listener),
	};
}

/** A helper's title that follows renames, for the rows that show one. */
export function useHelperTitle(ports: HelperLinkPorts, sessionId: string): string {
	const snapshot = useCallback(() => ports.helperTitle(sessionId), [ports, sessionId]);
	return useSyncExternalStore(ports.subscribe, snapshot, snapshot);
}

/** The one holder lookup the §4 sender link and an inline helper name share. */
export interface SessionHolderLookup {
	viewRegistry?: {
		findSessionHolder(id: string): SessionHolder | null;
		/**
		 * [[Claude Code sub-agent tabs]] §6: the tab whose process runs a
		 * live helper, so a row's link can open the helper's tab.
		 */
		findHelperParent?(id: string): HelperParent | null;
		/** I433: fires when which tabs hold which sessions may have changed. */
		subscribeHolders?: (this: void, listener: () => void) => () => void;
	} | null;
}

const NO_SUBSCRIBE = (): (() => void) => () => {};

/**
 * I433: whether a tab holds `sessionId` now, re-read when the registry says
 * holders changed. A boolean snapshot, so a row re-renders only when its own
 * answer changes.
 */
export function useSessionHeld(plugin: SessionHolderLookup, sessionId: string): boolean {
	const registry = plugin.viewRegistry ?? null;
	const subscribe = registry?.subscribeHolders ?? NO_SUBSCRIBE;
	const snapshot = useCallback(
		() =>
			(registry?.findSessionHolder(sessionId) ?? null) !== null ||
			// Sub-agent tabs §6: a live helper no tab holds links too.
			(registry?.findHelperParent?.(sessionId) ?? null) !== null,
		[registry, sessionId],
	);
	return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** I420 part 1 §4: a saved record can open `sessionId`, re-read on settings changes. */
export function useSessionSaved(ports: HelperLinkPorts | null, sessionId: string): boolean {
	const subscribe = ports?.subscribe ?? NO_SUBSCRIBE;
	const snapshot = useCallback(
		() => sessionId !== "" && ports?.canOpenSession?.(sessionId) === true,
		[ports, sessionId],
	);
	return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * I420 part 1 §4: reveal the tab that holds `sessionId` anywhere, else open
 * its saved record in the clicking tab's view (which joins the process that
 * keeps it, §2), else say the chat isn't open in a tab.
 */
export function revealOrOpenSession(
	sessionId: string,
	deps: {
		/**
		 * [[Claude Code sub-agent tabs]] §6: open a live helper (or attach its
		 * holder in place) first, as `revealSessionTab` does. True when it did.
		 */
		openLiveHelper?(id: string): boolean;
		findSessionHolder(id: string): { reveal(): void } | null;
		hasRecord(id: string): boolean;
		open(id: string): void;
		notice(): void;
	},
): void {
	if (deps.openLiveHelper?.(sessionId)) return;
	const holder = deps.findSessionHolder(sessionId);
	if (holder) holder.reveal();
	else if (deps.hasRecord(sessionId)) deps.open(sessionId);
	else deps.notice();
}

/** §6: the live-helper step of a panel's `revealOrOpenSession` deps. */
export function liveHelperOpener(registry: {
	findHelperParent?(id: string): HelperParent | null;
	findSessionHolder(id: string): SessionHolder | null;
}): (id: string) => boolean {
	return (id) =>
		!!registry.findHelperParent &&
		runLiveHelperOpen(id, {
			findHelperParent: (sid) => registry.findHelperParent?.(sid) ?? null,
			findSessionHolder: (sid) => registry.findSessionHolder(sid),
		}) !== null;
}

/**
 * I422: reveal the tab holding `sessionId` (the §1 holder lookup, read on
 * click), or say the chat isn't open in a tab.
 */
export function revealSessionTab(plugin: SessionHolderLookup, sessionId: string): void {
	const registry = plugin.viewRegistry ?? null;
	// [[Claude Code sub-agent tabs]] §6: a live helper opens (or its holder
	// attaches in place) first, as Session History's Restore does; then a
	// tab that holds the session; then the notice.
	if (registry?.findHelperParent) {
		const opened = runLiveHelperOpen(sessionId, {
			findHelperParent: (id) => registry.findHelperParent?.(id) ?? null,
			findSessionHolder: (id) => registry.findSessionHolder(id),
		});
		if (opened !== null) return;
	}
	const holder = registry?.findSessionHolder(sessionId) ?? null;
	if (holder) holder.reveal();
	else new Notice(t("notices.chatNotOpenInTab"));
}
