/**
 * First-run card (design C) – pure decisions.
 *
 * Given the plugin's detection facts, the agent the user would talk to, the
 * plugin's setup registry and card-local view state, return the one card a
 * first-run surface (the empty tab, or the zero-tab landing) shows, or null.
 *
 * Rule: show nothing when the target works; otherwise one card with the
 * single step closest to chatting, stated as a measured fact ("found a
 * `claude` command"). Never switch agents on the user's behalf.
 *
 * Copy is returned as i18n keys with params, never as literals, so the view
 * renders it through `t()`. Params named in `code` render as inline code.
 *
 * Vault spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */

import type { TranslationKey } from "../i18n";

// ── Inputs ────────────────────────────────────────────────────────────────

export interface FirstRunAgent {
	id: string;
	displayName: string;
	/** Only built-ins get a card; custom agents never do (I-FRO2). */
	builtIn: boolean;
	/** npm package for the one-step install or connector, null when none. */
	npmPackage: string | null;
	/** The CLI people install (`claude`) when the connector is separate. */
	cliProbe?: string;
	/** The configured command, named when the agent still can't be reached. */
	command?: string;
}

export interface PathMissingFact {
	/** The configured absolute command that doesn't exist. */
	configured: string;
	/** Whether the built-in's default command resolves here. */
	defaultResolves: boolean;
}

/** The three facts that answer together after `ready` (§ 1 Delivery). */
export interface FirstRunRestFacts {
	cliOnly: ReadonlySet<string>;
	nodeAvailable: boolean;
	pathMissing: ReadonlyMap<string, PathMissingFact>;
}

export interface FirstRunFacts {
	/** The `detectionEpoch` at which the probe producing these started. */
	epoch: number;
	/** Agents whose command resolves. null until `ready` answers. */
	ready: ReadonlySet<string> | null;
	/** `cliOnly`, `nodeAvailable`, `pathMissing`; null until they answer. */
	rest: FirstRunRestFacts | null;
	/**
	 * The latest `rest` answered in any epoch. A setup entry's card renders
	 * from it while the current epoch's `rest` is pending, so a settle or a
	 * foreign clear never hides it for a probe round (§ 4: the entry owns
	 * the card). Step cards still wait for current `rest`.
	 */
	lastRest?: FirstRunRestFacts | null;
}

export type SetupAction = "add-connector" | "install" | "use-default";

/** One entry of the plugin-owned setup registry, keyed by agent id. */
export type SetupEntry =
	| { agentId: string; action: SetupAction; phase: "running" }
	| { agentId: string; action: SetupAction; phase: "failed"; message: string }
	| { agentId: string; action: SetupAction; phase: "checking"; awaitEpoch: number }
	| { agentId: string; action: SetupAction; phase: "unreachable" };

/** Card-local view state. */
export interface FirstRunCardView {
	/** Agent picked through Use another agent, or null. */
	focusAgentId: string | null;
	/** The chooser behind Use another agent is open. */
	choosing: boolean;
	/** The user clicked Set up <Target> on row 2. */
	showTargetStep: boolean;
}

export const INITIAL_CARD_VIEW: FirstRunCardView = {
	focusAgentId: null,
	choosing: false,
	showTargetStep: false,
};

export interface FirstRunCardInput {
	agents: readonly FirstRunAgent[];
	/** The tab's agent, or the default agent on the landing. */
	targetAgentId: string;
	defaultAgentId: string;
	surface: "tab" | "landing";
	/** Messages in this tab's chat (0 on the landing). */
	messageCount: number;
	/** This tab's session reached ready for this agent at least once. */
	sessionReachedReady: boolean;
	/** The store's facts; null on a cold store. */
	facts: FirstRunFacts | null;
	/** The facts are from an earlier epoch and a probe for the current one runs. */
	factsStale: boolean;
	setups: ReadonlyMap<string, SetupEntry>;
	view: FirstRunCardView;
}

// ── Output ────────────────────────────────────────────────────────────────

/** A translatable message: key, params, and which params render as code. */
export interface Msg {
	key: TranslationKey;
	params?: Record<string, string>;
	code?: string[];
}

export type CardAction =
	| { kind: "chat"; agentId: string }
	| { kind: "add-connector"; agentId: string; npmPackage: string }
	| { kind: "install"; agentId: string; npmPackage: string }
	| { kind: "copy-command"; command: string }
	| { kind: "open-guide"; agentId: string }
	| { kind: "redetect" }
	| { kind: "use-default-command"; agentId: string }
	| { kind: "open-settings" }
	| { kind: "use-another-agent" }
	| { kind: "set-up-target" }
	| { kind: "try-anyway"; agentId: string }
	| { kind: "focus"; agentId: string }
	| { kind: "back" }
	| { kind: "none" };

export interface CardButton {
	label: Msg;
	action: CardAction;
	/** Disabled, showing `label`, while work runs. */
	busy?: boolean;
}

export type CardRow = "2" | "6a" | "3" | "3'" | "6b" | "4" | "5";

export type CardState =
	| "step"
	| "probing"
	| "focus-found"
	| "choose"
	| "running"
	| "checking"
	| "unreachable";

export interface ChooserRow {
	agentId: string;
	label: string;
	fact: Msg;
}

export interface FirstRunCard {
	state: CardState;
	/** Which table row the step came from, when it is one. */
	row?: CardRow;
	/** The agent the card is about. */
	agentId: string;
	title: Msg;
	/** Absent for Checking for agents…. */
	body?: Msg;
	/** The installer's or settings write's message (failed entries). */
	error?: string;
	primary?: CardButton;
	links: CardButton[];
	chooser?: ChooserRow[];
}

// ── Constants and helpers ─────────────────────────────────────────────────

/** First-run priority for the found agent row 2 offers. */
export const FIRST_RUN_PRIORITY: readonly string[] = [
	"kiro-cli",
	"claude-code-acp",
	"codex-acp",
	"gemini-cli",
	"opencode-acp",
	"antigravity-acp",
];

/** Row 4 leads with Claude Code; row 5 with Kiro CLI (user decision). */
const LEAD_INSTALL_ID = "claude-code-acp";
const LEAD_GUIDE_ID = "kiro-cli";

export function installCommand(npmPackage: string): string {
	return `npm install -g ${npmPackage}@latest`;
}

const msg = (key: TranslationKey, params?: Record<string, string>, code?: string[]): Msg =>
	code ? { key, params, code } : params ? { key, params } : { key };

const USE_ANOTHER: CardButton = {
	label: msg("firstRun.useAnother"),
	action: { kind: "use-another-agent" },
};
const BACK: CardButton = { label: msg("firstRun.back"), action: { kind: "back" } };
const REDETECT: CardButton = { label: msg("firstRun.redetect"), action: { kind: "redetect" } };
const OPEN_SETTINGS: CardButton = {
	label: msg("firstRun.openSettings"),
	action: { kind: "open-settings" },
};

/** Facts for an entry card when no `rest` has answered yet in any epoch. */
const EMPTY_REST: FirstRunRestFacts = {
	cliOnly: new Set(),
	nodeAvailable: false,
	pathMissing: new Map(),
};

function find(agents: readonly FirstRunAgent[], id: string): FirstRunAgent | undefined {
	return agents.find((a) => a.id === id);
}

function nameOf(agents: readonly FirstRunAgent[], id: string): string {
	return find(agents, id)?.displayName ?? id;
}

/** The found agent row 2 offers instead of the target, or null. */
export function pickFoundAgent(
	agents: readonly FirstRunAgent[],
	ready: ReadonlySet<string>,
	defaultAgentId: string,
	exceptId: string,
): string | null {
	const ok = (id: string) => id !== exceptId && ready.has(id) && !!find(agents, id);
	if (ok(defaultAgentId)) return defaultAgentId;
	for (const id of FIRST_RUN_PRIORITY) if (ok(id)) return id;
	for (const a of agents) if (ok(a.id)) return a.id;
	return null;
}

function copyLink(npmPackage: string): CardButton {
	return {
		label: msg("firstRun.copyCommand"),
		action: { kind: "copy-command", command: installCommand(npmPackage) },
	};
}

// ── Steps ─────────────────────────────────────────────────────────────────

interface StepCtx {
	input: FirstRunCardInput;
	rest: FirstRunRestFacts;
	/** Offer Try starting <Target> anyway (in-tab, for the tab's own agent). */
	tryAnyway: boolean;
	/** The last link: Use another agent, or Back inside a focus. */
	tail: CardButton;
}

function tryLink(ctx: StepCtx): CardButton[] {
	if (!ctx.tryAnyway) return [];
	const target = ctx.input.targetAgentId;
	return [
		{
			label: msg("firstRun.tryAnyway", { agent: nameOf(ctx.input.agents, target) }),
			action: { kind: "try-anyway", agentId: target },
		},
	];
}

function row6a(ctx: StepCtx, a: FirstRunAgent, m: PathMissingFact): FirstRunCard {
	return {
		state: "step",
		row: "6a",
		agentId: a.id,
		title: msg("firstRun.pathMissing.title", { agent: a.displayName }),
		body: msg("firstRun.pathMissing.bodyDefault", { path: m.configured }, ["path"]),
		primary: {
			label: msg("firstRun.useDefault"),
			action: { kind: "use-default-command", agentId: a.id },
		},
		links: [OPEN_SETTINGS, ctx.tail],
	};
}

function row6b(ctx: StepCtx, a: FirstRunAgent, m: PathMissingFact): FirstRunCard {
	return {
		state: "step",
		row: "6b",
		agentId: a.id,
		title: msg("firstRun.pathMissing.title", { agent: a.displayName }),
		body: msg("firstRun.pathMissing.body", { path: m.configured }, ["path"]),
		primary: OPEN_SETTINGS,
		links: [REDETECT, ...tryLink(ctx), ctx.tail],
	};
}

function row3(ctx: StepCtx, a: FirstRunAgent, row: "3" | "3'"): FirstRunCard {
	const pkg = a.npmPackage as string;
	return {
		state: "step",
		row,
		agentId: a.id,
		title: msg("firstRun.setUp.title", { agent: a.displayName }),
		body: msg("firstRun.cliFound.body", { cli: a.cliProbe as string }, ["cli"]),
		primary: {
			label: msg("firstRun.addConnector"),
			action: { kind: "add-connector", agentId: a.id, npmPackage: pkg },
		},
		links: [copyLink(pkg), ...(row === "3" ? tryLink(ctx) : []), ctx.tail],
	};
}

function row4(ctx: StepCtx, a: FirstRunAgent): FirstRunCard {
	const pkg = a.npmPackage as string;
	return {
		state: "step",
		row: "4",
		agentId: a.id,
		title: msg("firstRun.install.title"),
		body: msg("firstRun.install.body", { agent: a.displayName }),
		primary: {
			label: msg("firstRun.installAgent", { agent: a.displayName }),
			action: { kind: "install", agentId: a.id, npmPackage: pkg },
		},
		links: [copyLink(pkg), ...tryLink(ctx), ctx.tail],
	};
}

function row5(ctx: StepCtx, a: FirstRunAgent): FirstRunCard {
	return {
		state: "step",
		row: "5",
		agentId: a.id,
		title: msg("firstRun.install.title"),
		body: msg("firstRun.guide.body", { agent: a.displayName }),
		primary: {
			label: msg("firstRun.openGuide"),
			action: { kind: "open-guide", agentId: a.id },
		},
		links: [REDETECT, ...tryLink(ctx), ctx.tail],
	};
}

const hasConnectorStep = (a: FirstRunAgent | undefined, rest: FirstRunRestFacts): boolean =>
	!!a && !!a.npmPackage && !!a.cliProbe && rest.cliOnly.has(a.id);

/**
 * One agent's own step (Set up <Target>, a focused agent, a setup entry):
 * 6a > 3 > 6b > 4 (if npm-installable and Node) > 5.
 */
function ownStep(ctx: StepCtx, a: FirstRunAgent): FirstRunCard {
	const { rest } = ctx;
	const missing = rest.pathMissing.get(a.id);
	if (missing?.defaultResolves) return row6a(ctx, a, missing);
	if (hasConnectorStep(a, rest)) return row3(ctx, a, "3");
	if (missing) return row6b(ctx, a, missing);
	if (a.npmPackage && rest.nodeAvailable) return row4(ctx, a);
	return row5(ctx, a);
}

/** Rows 6a > 3 > 3′ > 6b > 4 > 5 for the target, with the lead fallbacks. */
function targetStep(ctx: StepCtx, target: FirstRunAgent): FirstRunCard {
	const { rest, input } = ctx;
	const missing = rest.pathMissing.get(target.id);
	if (missing?.defaultResolves) return row6a(ctx, target, missing);
	if (hasConnectorStep(target, rest)) return row3(ctx, target, "3");
	for (const id of FIRST_RUN_PRIORITY) {
		const other = find(input.agents, id);
		if (other && id !== target.id && other.builtIn && hasConnectorStep(other, rest)) {
			return row3(ctx, other, "3'");
		}
	}
	if (missing) return row6b(ctx, target, missing);
	if (rest.nodeAvailable) {
		const installAgent = target.npmPackage ? target : find(input.agents, LEAD_INSTALL_ID);
		if (installAgent?.npmPackage) return row4(ctx, installAgent);
	}
	const guideAgent = target.npmPackage ? (find(input.agents, LEAD_GUIDE_ID) ?? target) : target;
	return row5(ctx, guideAgent);
}

// ── Setup entries ─────────────────────────────────────────────────────────

const BUSY_KEY: Record<SetupAction, TranslationKey> = {
	"add-connector": "firstRun.busy.addConnector",
	install: "firstRun.busy.install",
	"use-default": "firstRun.busy.useDefault",
};

const CHECKING_KEY: Record<SetupAction, TranslationKey> = {
	"add-connector": "firstRun.checkingSetup.addConnector",
	install: "firstRun.checkingSetup.install",
	"use-default": "firstRun.checkingSetup.useDefault",
};

const UNREACHABLE_KEY: Record<SetupAction, TranslationKey> = {
	"add-connector": "firstRun.unreachable.addConnector",
	install: "firstRun.unreachable.install",
	"use-default": "firstRun.unreachable.useDefault",
};

function entryCard(ctx: StepCtx, entry: SetupEntry): FirstRunCard {
	const { agents } = ctx.input;
	const agent = find(agents, entry.agentId) ?? {
		id: entry.agentId,
		displayName: entry.agentId,
		builtIn: true,
		npmPackage: null,
	};
	const name = agent.displayName;
	switch (entry.phase) {
		case "running": {
			const base = ownStep(ctx, agent);
			return {
				...base,
				state: "running",
				primary: {
					label: msg(BUSY_KEY[entry.action]),
					action: { kind: "none" },
					busy: true,
				},
				links: [],
			};
		}
		case "failed":
			return { ...ownStep(ctx, agent), error: entry.message };
		case "checking":
			return {
				state: "checking",
				agentId: agent.id,
				title: msg("firstRun.setUp.title", { agent: name }),
				body: msg(CHECKING_KEY[entry.action], { agent: name }),
				primary: {
					label: msg("firstRun.checkingSetup.button"),
					action: { kind: "none" },
					busy: true,
				},
				links: [],
			};
		case "unreachable": {
			// Name the command configured now (Signals tenet). `ctx.rest` can be
			// an earlier epoch's (§ 4), from before Use the default command wrote it.
			const command = agent.command?.trim() || undefined;
			return {
				state: "unreachable",
				agentId: agent.id,
				title: msg("firstRun.unreachable.title", { agent: name }),
				body: command
					? msg(UNREACHABLE_KEY[entry.action], { command }, ["command"])
					: msg("firstRun.unreachable.noCommand", { agent: name }),
				primary: OPEN_SETTINGS,
				links: [REDETECT, USE_ANOTHER],
			};
		}
	}
}

/**
 * How a setup entry stands against new facts. Only a `checking` entry
 * settles, and only on facts from a probe started at or after its
 * `awaitEpoch` (a probe started before the click never settles it).
 */
export function settlePending(
	entry: SetupEntry,
	facts: FirstRunFacts | null,
): "unchanged" | "ready" | "unreachable" {
	if (entry.phase !== "checking") return "unchanged";
	if (!facts || facts.ready === null || facts.epoch < entry.awaitEpoch) return "unchanged";
	return facts.ready.has(entry.agentId) ? "ready" : "unreachable";
}

// ── Chooser ───────────────────────────────────────────────────────────────

function chooserFact(a: FirstRunAgent, ready: ReadonlySet<string>, rest: FirstRunRestFacts | null): Msg {
	if (ready.has(a.id)) return msg("firstRun.fact.found");
	if (rest?.pathMissing.has(a.id)) return msg("firstRun.fact.pathMissing");
	if (rest && a.cliProbe && rest.cliOnly.has(a.id)) {
		return msg("firstRun.fact.cliFound", { cli: a.cliProbe }, ["cli"]);
	}
	if (a.npmPackage && rest?.nodeAvailable) return msg("firstRun.fact.oneStep");
	return msg("firstRun.fact.website");
}

function probingCard(agentId: string): FirstRunCard {
	return { state: "probing", agentId, title: msg("firstRun.checking.title"), links: [] };
}

// ── Main resolver ─────────────────────────────────────────────────────────

/**
 * The one card for this surface, or null. Null when the target is found,
 * is a custom agent, the chat has messages, this tab's session reached
 * ready, or no facts exist yet (cold store: the normal empty state shows).
 */
export function resolveFirstRunCard(input: FirstRunCardInput): FirstRunCard | null {
	const { agents, facts, setups, view, targetAgentId, defaultAgentId } = input;
	const target = find(agents, targetAgentId);
	if (!target?.builtIn) return null;
	if (input.messageCount > 0) return null;
	if (input.surface === "tab" && input.sessionReachedReady) return null;
	if (!facts || facts.ready === null) return null;
	const ready = facts.ready;
	if (ready.has(targetAgentId)) return null;

	const rest = facts.rest;
	// Setup entries render from the last answered `rest` (§ 4).
	const entryRest = rest ?? facts.lastRest ?? EMPTY_REST;
	const tab = input.surface === "tab";
	const ctxFor = (r: FirstRunRestFacts, tryAnyway: boolean, tail: CardButton): StepCtx => ({
		input,
		rest: r,
		tryAnyway,
		tail,
	});

	// The chooser.
	if (view.choosing) {
		return {
			state: "choose",
			agentId: targetAgentId,
			title: msg("firstRun.useAnother"),
			body: msg("firstRun.choose.body"),
			links: [BACK],
			chooser: agents
				.filter((a) => a.builtIn || ready.has(a.id))
				.map((a) => ({ agentId: a.id, label: a.displayName, fact: chooserFact(a, ready, rest) })),
		};
	}

	// A focused agent from the chooser.
	if (view.focusAgentId && view.focusAgentId !== targetAgentId) {
		const focus = find(agents, view.focusAgentId);
		if (focus && ready.has(focus.id)) {
			return {
				state: "focus-found",
				agentId: focus.id,
				title: msg("firstRun.focus.title", { agent: focus.displayName }),
				body: msg("firstRun.notSetUp.body", { agent: focus.displayName }),
				primary: {
					label: msg("firstRun.chatWith", { agent: focus.displayName }),
					action: { kind: "chat", agentId: focus.id },
				},
				links: [BACK],
			};
		}
		if (focus) {
			const entry = setups.get(focus.id);
			if (entry) return entryCard(ctxFor(entryRest, false, BACK), entry);
			if (!rest || input.factsStale) return probingCard(focus.id);
			return ownStep(ctxFor(rest, false, BACK), focus);
		}
	}

	// A setup entry for the target owns the card, whatever the view shows.
	const targetEntry = setups.get(targetAgentId);
	if (targetEntry) {
		return entryCard(ctxFor(entryRest, tab, USE_ANOTHER), targetEntry);
	}

	// Row 2: another found agent – one click to chat with it.
	const found = view.showTargetStep ? null : pickFoundAgent(agents, ready, defaultAgentId, targetAgentId);
	let step: FirstRunCard;
	if (found) {
		const foundName = nameOf(agents, found);
		step = {
			state: "step",
			row: "2",
			agentId: targetAgentId,
			title: msg("firstRun.notSetUp.title", { target: target.displayName }),
			body: msg("firstRun.notSetUp.body", { agent: foundName }),
			primary: {
				label: msg("firstRun.chatWith", { agent: foundName }),
				action: { kind: "chat", agentId: found },
			},
			links: [
				{
					label: msg("firstRun.setUp.title", { agent: target.displayName }),
					action: { kind: "set-up-target" },
				},
				USE_ANOTHER,
			],
		};
	} else {
		if (!rest) {
			// The step's own agent (e.g. the 3′ subject) may have an entry
			// running or settling; judge which agent from the last facts.
			if (facts.lastRest) {
				const lastCtx = ctxFor(facts.lastRest, tab, USE_ANOTHER);
				const lastStep = view.showTargetStep ? ownStep(lastCtx, target) : targetStep(lastCtx, target);
				const lastEntry = setups.get(lastStep.agentId);
				if (lastEntry) return entryCard(lastCtx, lastEntry);
			}
			return probingCard(targetAgentId);
		}
		const ctx = ctxFor(rest, tab, USE_ANOTHER);
		step = view.showTargetStep ? ownStep(ctx, target) : targetStep(ctx, target);
		// An entry for the step's own agent (e.g. the 3′ subject) owns it.
		const entry = setups.get(step.agentId);
		if (entry) return entryCard(ctx, entry);
	}

	// Stale facts on screen while a fresh probe runs: never show a stale step.
	if (input.factsStale) return probingCard(targetAgentId);
	return step;
}
