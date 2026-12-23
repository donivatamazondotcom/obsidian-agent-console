/**
 * "What's new" highlights registry (I300). Data only: add one entry per
 * release that has something worth telling existing users about. Strings
 * live in `i18n/en.ts`; other locales fall back to English.
 */
import type { WhatsNewHighlight } from "../resolvers/whats-new";

/** The first release with a highlight. Users from before it see from here. */
export const FIRST_TRACKED = "2.5.0";

// Within one version, registry order is card order (the sort is stable).
export const HIGHLIGHTS: readonly WhatsNewHighlight[] = [
	{
		id: "helpers",
		version: "2.6.0",
		titleKey: "chat.whatsNew.helpers.title",
		bodyKey: "chat.whatsNew.helpers.body",
		docs: {
			labelKey: "chat.whatsNew.docs.helperSessions",
			path: "usage/helper-sessions",
		},
	},
	{
		id: "tab-list",
		version: "2.6.0",
		titleKey: "chat.whatsNew.tabList.title",
		bodyKey: "chat.whatsNew.tabList.body",
		action: { kind: "openTabList" },
		docs: {
			labelKey: "chat.whatsNew.docs.tabbedSessions",
			path: "usage/tabbed-sessions#find-any-tab",
		},
	},
	{
		id: "auto-allow-per-agent",
		version: "2.6.0",
		titleKey: "chat.whatsNew.autoAllow.title",
		bodyKey: "chat.whatsNew.autoAllow.body",
		docs: {
			labelKey: "chat.whatsNew.docs.editing",
			path: "usage/editing#auto-allow-permissions",
		},
	},
	{
		id: "vertical-tabs",
		version: "2.5.0",
		titleKey: "chat.whatsNew.verticalTabs.title",
		bodyKey: "chat.whatsNew.verticalTabs.body",
		action: { kind: "toggleTabDisplay" },
	},
];
