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
import { deriveHelperTitle } from "../resolvers/helper-tray";
import { findSessionRecord } from "../utils/session-record-key";
import type { HelperLinkPorts } from "./ToolCallBlock";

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
		findSessionHolder(id: string): { reveal(): void } | null;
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
		() => (registry?.findSessionHolder(sessionId) ?? null) !== null,
		[registry, sessionId],
	);
	return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * I422: reveal the tab holding `sessionId` (the §1 holder lookup, read on
 * click), or say the chat isn't open in a tab.
 */
export function revealSessionTab(plugin: SessionHolderLookup, sessionId: string): void {
	const holder = plugin.viewRegistry?.findSessionHolder(sessionId) ?? null;
	if (holder) holder.reveal();
	else new Notice(t("notices.chatNotOpenInTab"));
}
