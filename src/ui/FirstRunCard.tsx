/**
 * The first-run card (design C § 3–§ 5): one card with the single step
 * closest to chatting, shown in an empty tab and on the zero-tab landing when
 * the agent the user would talk to isn't usable.
 *
 * - `useFirstRunFacts`: subscribes to the plugin's facts store (seeded
 *   synchronously on first render) and, when enabled, starts the probes a
 *   surface needs: `ready` first, then the CLI, Node and path facts only once
 *   `ready` answered without a built-in target. ChatView uses it at zero tabs
 *   and for the What's new hold; a tab gets the same subscription through
 *   `useFirstRunTabGate`.
 * - `useFirstRunCard`: builds the resolver input through
 *   `buildFirstRunCardInput` (the same input the gates use, so the card and
 *   the send block can't disagree), keeps the card-local view state, and
 *   sends clicks to the plugin store. Surfaces never settle setups.
 * - `FirstRunCardView`: renders the card with real buttons; commands and
 *   paths render as React text inside `<code>`.
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */
import * as React from "react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { t } from "../i18n";
import type { AgentClientPluginSettings } from "../plugin";
import {
	INITIAL_CARD_VIEW,
	resolveFirstRunCard,
	type CardAction,
	type CardButton,
	type FirstRunCard,
	type FirstRunCardView as CardViewState,
	type Msg,
} from "../resolvers/first-run-card";
import type { FirstRunSnapshot, FirstRunStore } from "../services/first-run-store";
import {
	buildFirstRunCardInput,
	isBuiltInAgent,
	type FirstRunSurface,
} from "../services/first-run-gate";
import { BUILTIN_AGENT_INSTALLS, docsSetupUrl } from "../services/agent-packages";

/** How long Copy command reads "Copied". */
const COPIED_MS = 1500;

export type FirstRunCardStore = Pick<
	FirstRunStore,
	| "getSnapshot"
	| "subscribe"
	| "ensure"
	| "detectAgents"
	| "startSetup"
	| "redetect"
	| "setDefaultAgentFromCard"
>;

// ── Facts ──────────────────────────────────────────────────────────────────

export interface FirstRunFactsOptions {
	/** The agent the user would talk to (the default agent at zero tabs). */
	targetAgentId: string;
	getSettings: () => AgentClientPluginSettings;
	/** Start probes (false: subscribe only, e.g. ChatView while tabs are open). */
	enabled: boolean;
}

export function useFirstRunFacts(
	store: Pick<FirstRunStore, "getSnapshot" | "subscribe" | "ensure" | "detectAgents">,
	opts: FirstRunFactsOptions,
): FirstRunSnapshot {
	const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
	const builtIn = isBuiltInAgent(opts.getSettings(), opts.targetAgentId);
	const ready = snapshot.facts?.ready ?? null;
	const readyCurrent = ready !== null && snapshot.facts?.epoch === snapshot.epoch;
	const targetMissing = readyCurrent && builtIn && !ready.has(opts.targetAgentId);
	const { enabled } = opts;
	useEffect(() => {
		if (!enabled) return;
		if (targetMissing) store.ensure();
		else if (!readyCurrent) void store.detectAgents().catch(() => {});
	}, [enabled, targetMissing, readyCurrent, snapshot.epoch, store]);
	return snapshot;
}

// ── Card state and clicks ──────────────────────────────────────────────────

/** What a click does outside the store; each surface supplies its own. */
export interface FirstRunCardActions {
	/** Start a chat with this agent (tab: new chat in this tab; landing: a new tab). */
	chat: (agentId: string) => void;
	/** Try starting <Target> anyway (tabs only; absent on the landing). */
	tryAnyway?: () => void;
	openSettings: () => void;
	openUrl: (url: string) => void;
	copyText: (text: string) => Promise<void>;
}

export interface UseFirstRunCardArgs {
	store: FirstRunCardStore;
	getSettings: () => AgentClientPluginSettings;
	/** The surface's subscribed snapshot (re-renders on every store change). */
	snapshot: FirstRunSnapshot;
	surface: Omit<FirstRunSurface, "view">;
	actions: FirstRunCardActions;
}

export interface UseFirstRunCardResult {
	card: FirstRunCard | null;
	onAction: (action: CardAction) => void;
	/** Copy command just copied (its label reads "Copied"). */
	copied: boolean;
}

export function useFirstRunCard(args: UseFirstRunCardArgs): UseFirstRunCardResult {
	const target = args.surface.targetAgentId;
	// View state belongs to one target: a different target starts fresh.
	const [viewState, setViewState] = useState<{ target: string; view: CardViewState }>({
		target,
		view: INITIAL_CARD_VIEW,
	});
	const view = viewState.target === target ? viewState.view : INITIAL_CARD_VIEW;
	const [copied, setCopied] = useState(false);
	const copiedTimerRef = useRef<number | null>(null);

	const card = resolveFirstRunCard(
		buildFirstRunCardInput(args.snapshot, args.getSettings(), {
			...args.surface,
			view,
		}),
	);

	const liveRef = useRef({ args, view, card });
	liveRef.current = { args, view, card };

	useEffect(
		() => () => {
			if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
		},
		[],
	);

	const onAction = useCallback((action: CardAction) => {
		const { args: a, view: v, card: c } = liveRef.current;
		const currentTarget = a.surface.targetAgentId;
		const setView = (next: CardViewState) =>
			setViewState({ target: currentTarget, view: next });
		switch (action.kind) {
			case "chat":
				setView(INITIAL_CARD_VIEW);
				void a.store.setDefaultAgentFromCard(action.agentId);
				a.actions.chat(action.agentId);
				return;
			case "add-connector":
				a.store.startSetup(action.agentId, "add-connector");
				return;
			case "install":
				a.store.startSetup(action.agentId, "install");
				return;
			case "use-default-command":
				a.store.startSetup(action.agentId, "use-default");
				return;
			case "copy-command":
				void a.actions.copyText(action.command).then(
					() => {
						setCopied(true);
						if (copiedTimerRef.current !== null) {
							window.clearTimeout(copiedTimerRef.current);
						}
						copiedTimerRef.current = window.setTimeout(() => {
							copiedTimerRef.current = null;
							setCopied(false);
						}, COPIED_MS);
					},
					() => undefined,
				);
				return;
			case "open-guide": {
				const install = BUILTIN_AGENT_INSTALLS.find((i) => i.id === action.agentId);
				if (install) a.actions.openUrl(docsSetupUrl(install.docsSlug));
				return;
			}
			case "redetect":
				a.store.redetect(c?.agentId);
				return;
			case "open-settings":
				a.actions.openSettings();
				return;
			case "use-another-agent":
				setView({ ...INITIAL_CARD_VIEW, choosing: true });
				return;
			case "set-up-target":
				setView({ ...INITIAL_CARD_VIEW, showTargetStep: true });
				return;
			case "try-anyway":
				a.actions.tryAnyway?.();
				return;
			case "focus":
				setView(
					action.agentId === currentTarget
						? { ...INITIAL_CARD_VIEW, showTargetStep: true }
						: { focusAgentId: action.agentId, choosing: false, showTargetStep: false },
				);
				return;
			case "back":
				// From a focused agent back to the chooser; from the chooser home.
				setView(
					v.focusAgentId !== null
						? { ...INITIAL_CARD_VIEW, choosing: true }
						: INITIAL_CARD_VIEW,
				);
				return;
			case "none":
				return;
		}
	}, []);

	return { card, onAction, copied };
}

// ── Rendering ──────────────────────────────────────────────────────────────

/** Long paths and commands may break after a `/` or `\`, never mid-word. */
function withSlashBreaks(value: string): React.ReactNode {
	const parts = value.split(/(?<=[/\\])/);
	return parts.map((part, i) => (
		<React.Fragment key={i}>
			{part}
			{i < parts.length - 1 && <wbr />}
		</React.Fragment>
	));
}

/** A translated message; params named in `code` render inside `<code>`. */
function renderMsg(m: Msg): React.ReactNode {
	if (!m.code || m.code.length === 0) return t(m.key, m.params);
	const code = m.code;
	return t(m.key)
		.split(/(\{\w+\})/)
		.map((part, i) => {
			const token = /^\{(\w+)\}$/.exec(part);
			const value = token ? m.params?.[token[1]] : undefined;
			if (!token || value === undefined) return <React.Fragment key={i}>{part}</React.Fragment>;
			return code.includes(token[1]) ? (
				<code key={i} translate="no">
					{withSlashBreaks(value)}
				</code>
			) : (
				<React.Fragment key={i}>{value}</React.Fragment>
			);
		});
}

function buttonLabel(b: CardButton, copied: boolean): React.ReactNode {
	if (copied && b.action.kind === "copy-command") return t("firstRun.copied");
	return renderMsg(b.label);
}

export interface FirstRunCardViewProps {
	card: FirstRunCard;
	onAction: (action: CardAction) => void;
	copied?: boolean;
}

export function FirstRunCardView({ card, onAction, copied = false }: FirstRunCardViewProps) {
	const { primary, links, chooser } = card;
	return (
		<div className="agent-client-first-run-card" data-state={card.state}>
			<div className="agent-client-first-run-title">{renderMsg(card.title)}</div>
			<div className="agent-client-first-run-body" aria-live="polite">
				{card.body && <p>{renderMsg(card.body)}</p>}
				{card.error && <p className="agent-client-first-run-error">{card.error}</p>}
			</div>
			{chooser && chooser.length > 0 && (
				<div className="agent-client-first-run-chooser">
					{chooser.map((row) => (
						<button
							key={row.agentId}
							type="button"
							className="agent-client-first-run-choice"
							onClick={() => onAction({ kind: "focus", agentId: row.agentId })}
						>
							<span className="agent-client-first-run-choice-name">{row.label}</span>
							<span className="agent-client-first-run-choice-fact">
								{renderMsg(row.fact)}
							</span>
						</button>
					))}
				</div>
			)}
			{(primary || links.length > 0) && (
				<div className="agent-client-first-run-actions">
					{primary && (
						<div className="agent-client-first-run-primary-row">
							<button
								type="button"
								className="mod-cta agent-client-first-run-primary"
								disabled={primary.busy === true}
								onClick={() => onAction(primary.action)}
							>
								{buttonLabel(primary, copied)}
							</button>
						</div>
					)}
					{links.length > 0 && (
						<div className="agent-client-first-run-links">
							{links.map((link, i) => {
								const linkButton = (
									<button
										type="button"
										className="agent-client-first-run-link"
										disabled={link.busy === true}
										onClick={() => onAction(link.action)}
									>
										{buttonLabel(link, copied)}
									</button>
								);
								const key = `${link.action.kind}-${i}`;
								if (i === 0) return <React.Fragment key={key}>{linkButton}</React.Fragment>;
								// The dot travels with the link after it, so a wrapped line never
								// ends on a lone dot. A visual separator only; each link is its own button.
								return (
									<span key={key} className="agent-client-first-run-link-group">
										<span className="agent-client-first-run-sep" aria-hidden="true">
											·
										</span>
										{linkButton}
									</span>
								);
							})}
						</div>
					)}
				</div>
			)}
		</div>
	);
}
