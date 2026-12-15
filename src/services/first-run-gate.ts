/**
 * First-run gate (design C § 3, § 6): one definition of "a card is visible
 * for this surface", shared by every caller that blocks a start or a send.
 *
 * `buildFirstRunCardInput` turns the store snapshot and the settings into the
 * resolver's input; `isFirstRunCardVisible` asks the resolver. ChatPanel reads
 * it at render (spawn gate, send button, placeholder) and at call time
 * (`canStart`, `canSend`, `sendMessage`, quick prompts), and the card hook
 * renders from the same input, so the card and the gates can't disagree.
 *
 * Pure: no React, no Obsidian.
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */
import type { AgentClientPluginSettings } from "../plugin";
import {
	INITIAL_CARD_VIEW,
	resolveFirstRunCard,
	type FirstRunAgent,
	type FirstRunCardInput,
	type FirstRunCardView,
} from "../resolvers/first-run-card";
import type { FirstRunSnapshot } from "./first-run-store";
import { BUILTIN_AGENT_INSTALLS } from "./agent-packages";
import { builtInAgentIds } from "./builtin-agents";
import { findAgentSettings, getAvailableAgentsFromSettings } from "./session-helpers";

/** The agents the resolver knows about: every configured agent, in order. */
export function firstRunAgentsFrom(
	settings: AgentClientPluginSettings,
): FirstRunAgent[] {
	const builtIns = new Set(builtInAgentIds(settings));
	return getAvailableAgentsFromSettings(settings).map((a) => {
		const install = BUILTIN_AGENT_INSTALLS.find((i) => i.id === a.id);
		const command = findAgentSettings(settings, a.id)?.command;
		return {
			id: a.id,
			displayName: a.displayName,
			builtIn: builtIns.has(a.id),
			npmPackage: install?.npmPackage ?? null,
			...(install?.cliProbe ? { cliProbe: install.cliProbe } : {}),
			...(command ? { command } : {}),
		};
	});
}

/** Whether a configured agent is a built-in (only built-ins get a card). */
export function isBuiltInAgent(
	settings: AgentClientPluginSettings,
	agentId: string,
): boolean {
	return builtInAgentIds(settings).includes(agentId);
}

export interface FirstRunSurface {
	/** The tab's agent, or the default agent on the landing. */
	targetAgentId: string;
	surface: "tab" | "landing";
	/** Messages in this tab's chat (0 on the landing). */
	messageCount: number;
	/** This tab's session reached ready for this agent at least once. */
	sessionReachedReady: boolean;
	view?: FirstRunCardView;
}

export function buildFirstRunCardInput(
	snapshot: FirstRunSnapshot,
	settings: AgentClientPluginSettings,
	surface: FirstRunSurface,
): FirstRunCardInput {
	const facts = snapshot.facts;
	return {
		agents: firstRunAgentsFrom(settings),
		targetAgentId: surface.targetAgentId,
		defaultAgentId: settings.defaultAgentId,
		surface: surface.surface,
		messageCount: surface.messageCount,
		sessionReachedReady: surface.sessionReachedReady,
		facts,
		// § 2 Stale facts on screen: a probe for the current epoch runs and
		// the facts shown come from an earlier one.
		factsStale:
			facts !== null && snapshot.probing && facts.epoch !== snapshot.epoch,
		setups: snapshot.setups,
		view: surface.view ?? INITIAL_CARD_VIEW,
	};
}

/** `setupNeeded` (§ 6): a card is visible for this surface. */
export function isFirstRunCardVisible(
	snapshot: FirstRunSnapshot,
	settings: AgentClientPluginSettings,
	surface: FirstRunSurface,
): boolean {
	return (
		resolveFirstRunCard(buildFirstRunCardInput(snapshot, settings, surface)) !==
		null
	);
}

export interface WhatsNewHoldArgs {
	/** The active tab's agent, or the default agent at zero tabs. */
	targetAgentId: string;
	/** The active tab's session reached ready for this agent (a measured start). */
	sessionReachedReady: boolean;
}

/**
 * The What's new hold (§ 7): held while the agent the user would talk to is
 * a built-in missing from the store's facts (kept across clears until new
 * facts answer). A measured start releases it whatever detection says; with
 * no facts yet nothing is held.
 */
export function shouldHoldWhatsNew(
	snapshot: FirstRunSnapshot,
	settings: AgentClientPluginSettings,
	args: WhatsNewHoldArgs,
): boolean {
	const ready = snapshot.facts?.ready ?? null;
	if (ready === null) return false;
	if (args.sessionReachedReady) return false;
	if (!isBuiltInAgent(settings, args.targetAgentId)) return false;
	return !ready.has(args.targetAgentId);
}
