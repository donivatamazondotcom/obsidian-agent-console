/**
 * "What's new" card (I300), shown once per chat view after an update.
 *
 * It lives above the tab panels (TabsLayout's `notice` slot, or the top of
 * the zero-tab landing), never inside a panel: every tab's panel stays
 * mounted, so anything shown "once" must not live in ChatPanel (I206).
 *
 * Hot path: the card is memoized on stable props and subscribes to three
 * primitives only (`lastSeenVersion`, `tabDisplay`, the forced flag), so
 * per-turn session saves, rail width commits and tab switches don't render
 * it. ChatView doesn't subscribe at all – `useWhatsNewNotice` hands it one
 * stable element.
 */
import * as React from "react";
const { useMemo, useRef, useEffect, useId, useSyncExternalStore } = React;
import { setIcon } from "obsidian";
import type { AgentClientPluginSettings, TabDisplay } from "../plugin";
import {
	deriveWhatsNewHighlights,
	docsUrl,
	nextLastSeenVersion,
	releaseCore,
	releaseNotesUrl,
	type WhatsNewHighlight,
} from "../resolvers/whats-new";
import { FIRST_TRACKED, HIGHLIGHTS } from "../whats-new/highlights";
import type { WhatsNewForcedStore } from "../whats-new/forced-store";
import { t } from "../i18n";
import { tooltipRef } from "./shared/useTooltip";
import { getLogger } from "../utils/logger";

export interface WhatsNewSettingsStore {
	subscribe: (listener: () => void) => () => void;
	getSnapshot: () => {
		lastSeenVersion?: string;
		tabDisplay: TabDisplay;
	};
	updateSettings: (
		updates: Partial<AgentClientPluginSettings>,
	) => Promise<void>;
}

interface WhatsNewCardProps {
	settingsStore: WhatsNewSettingsStore;
	forcedStore: WhatsNewForcedStore;
	currentVersion: string;
	/**
	 * Called after a dismiss that happened while focus was inside the card,
	 * so keyboard focus isn't left on `body` when the card unmounts.
	 */
	onDismissed?: () => void;
	/** Test seam: the shipped registry by default. */
	highlights?: readonly WhatsNewHighlight[];
	/**
	 * Opens this view's tab list (the ChatView instance, a stable reference;
	 * called as a method because it reads `this`). Without it, or without
	 * tabs, the Show tab list button isn't rendered (I535).
	 */
	tabListHost?: WhatsNewTabListHost;
	hasTabs?: boolean;
}

/** What Show tab list needs from the chat view. */
export interface WhatsNewTabListHost {
	showTabList(): void;
}

function logWriteFailure(what: string) {
	return (err: unknown) =>
		getLogger().warn(`[What's new] Couldn't save ${what}:`, err);
}

function DismissButton({ onClick }: { onClick: () => void }) {
	const ref = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (ref.current) setIcon(ref.current, "x");
	}, []);
	return (
		<button
			ref={ref}
			type="button"
			className="clickable-icon agent-client-whats-new-dismiss"
			aria-label={t("chat.whatsNew.dismiss")}
			onClick={onClick}
		/>
	);
}

function WhatsNewCardImpl({
	settingsStore,
	forcedStore,
	currentVersion,
	onDismissed,
	highlights = HIGHLIGHTS,
	tabListHost,
	hasTabs,
}: WhatsNewCardProps) {
	const regionRef = useRef<HTMLDivElement>(null);
	const lastSeen = useSyncExternalStore(
		settingsStore.subscribe,
		() => settingsStore.getSnapshot().lastSeenVersion,
		() => settingsStore.getSnapshot().lastSeenVersion,
	);
	const tabDisplay = useSyncExternalStore(
		settingsStore.subscribe,
		() => settingsStore.getSnapshot().tabDisplay,
		() => settingsStore.getSnapshot().tabDisplay,
	);
	const forced = useSyncExternalStore(
		forcedStore.subscribe,
		forcedStore.get,
		forcedStore.get,
	);
	const headingId = useId();

	const current = useMemo(
		() => releaseCore(currentVersion),
		[currentVersion],
	);
	const shown = useMemo(
		() =>
			current === undefined
				? []
				: deriveWhatsNewHighlights({
						highlights,
						current,
						lastSeen,
						forced,
						firstTracked: FIRST_TRACKED,
					}),
		[highlights, current, lastSeen, forced],
	);

	if (current === undefined || shown.length === 0) return null;

	const notesUrl = releaseNotesUrl(current);

	const onDismiss = () => {
		const doc = regionRef.current?.ownerDocument;
		const hadFocus =
			doc !== undefined &&
			regionRef.current?.contains(doc.activeElement) === true;
		forcedStore.set(false);
		const next = nextLastSeenVersion(lastSeen, current);
		if (next !== undefined) {
			settingsStore
				.updateSettings({ lastSeenVersion: next })
				.catch(logWriteFailure("the dismissed version"));
		}
		if (hadFocus) onDismissed?.();
	};

	const onToggleTabDisplay = () => {
		const next: TabDisplay =
			tabDisplay === "vertical" ? "horizontal" : "vertical";
		settingsStore
			.updateSettings({ tabDisplay: next })
			.catch(logWriteFailure("the tab display"));
	};

	const renderAction = (h: WhatsNewHighlight) => {
		if (!h.action) return null;
		switch (h.action.kind) {
			case "toggleTabDisplay":
				return (
					<button
						type="button"
						className="agent-client-whats-new-action"
						onClick={onToggleTabDisplay}
					>
						{tabDisplay === "vertical"
							? t("chat.whatsNew.switchBackToTopTabs")
							: t("chat.whatsNew.tryVerticalTabs")}
					</button>
				);
			case "openTabList":
				if (!tabListHost || !hasTabs) return null;
				return (
					<button
						type="button"
						className="agent-client-whats-new-action"
						onClick={() => tabListHost.showTabList()}
					>
						{t("chat.whatsNew.showTabList")}
					</button>
				);
		}
	};

	const renderTitle = (h: WhatsNewHighlight) => {
		const title = t(h.titleKey);
		if (!h.docs) return title;
		return (
			<a
				ref={tooltipRef({
					visibleLabel: title,
					reason: t("chat.whatsNew.docsTooltip", {
						page: t(h.docs.labelKey),
					}),
				})}
				className="agent-client-whats-new-title-link"
				href={docsUrl(h.docs.path)}
				target="_blank"
				rel="noopener"
			>
				{title}
			</a>
		);
	};

	return (
		<div
			ref={regionRef}
			className="agent-client-whats-new"
			role="region"
			aria-labelledby={headingId}
		>
			<div className="agent-client-whats-new-header">
				<h3 id={headingId} className="agent-client-whats-new-heading">
					{t("chat.whatsNew.heading")}
				</h3>
				<DismissButton onClick={onDismiss} />
			</div>
			{shown.map((h) => (
				<div key={h.id} className="agent-client-whats-new-item">
					<div className="agent-client-whats-new-title">
						{renderTitle(h)}
					</div>
					<div className="agent-client-whats-new-body">
						{t(h.bodyKey)}
					</div>
					{renderAction(h)}
				</div>
			))}
			{notesUrl !== undefined && (
				<a
					className="agent-client-whats-new-link"
					href={notesUrl}
					target="_blank"
					rel="noopener"
				>
					{t("chat.whatsNew.releaseNotes")}
				</a>
			)}
		</div>
	);
}

export const WhatsNewCard = React.memo(WhatsNewCardImpl);

/** What `useWhatsNewNotice` needs from the plugin (stable references). */
export interface WhatsNewHost {
	settingsService: WhatsNewSettingsStore;
	whatsNewForced: WhatsNewForcedStore;
	manifest: { version: string };
}

/**
 * One stable card element for a chat view. Call it next to `useTabDisplay`,
 * ABOVE ChatView's zero-tab early return: calling it beside the TabsLayout
 * JSX would change the hook count between the landing and tabs and crash
 * with "Rendered more hooks".
 */
export function useWhatsNewNotice(
	host: WhatsNewHost,
	onDismissed: () => void,
	tabListHost: WhatsNewTabListHost,
	hasTabs: boolean,
): React.ReactElement {
	const { settingsService, whatsNewForced } = host;
	const version = host.manifest.version;
	return useMemo(
		() => (
			<WhatsNewCard
				settingsStore={settingsService}
				forcedStore={whatsNewForced}
				currentVersion={version}
				onDismissed={onDismissed}
				tabListHost={tabListHost}
				hasTabs={hasTabs}
			/>
		),
		[settingsService, whatsNewForced, version, onDismissed, tabListHost, hasTabs],
	);
}
