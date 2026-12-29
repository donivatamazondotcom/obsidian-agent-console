import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MutableRefObject, RefObject } from "react";
import { setTooltip } from "obsidian";
import { scheduleViewRefocus } from "./composer-focus";
import { getLogger } from "../utils/logger";
import type { KiroAsk, PermissionOption, PermissionScopeChoice, PermissionScopeOffer } from "../types/chat";
import { KIRO_PERMISSION_DOCS_PATH, type KiroAskHintStore } from "../services/kiro-ask-hint-store";
import { docsUrl } from "../resolvers/whats-new";
import { t } from "../i18n";

/** I544 P3: which agent the "why Kiro asks" line tells the user to edit. */
export type KiroAskHintVariant = "own" | "helper" | "default";

export interface KiroAskHint {
	store: KiroAskHintStore;
	variant: KiroAskHintVariant;
	/** I544 P5: why Kiro asks (measured), undefined on V2. */
	ask?: KiroAsk;
	/** I544 P5: Auto-allow answers this tab's requests. */
	autoAllowOn?: boolean;
}

const noSubscribe = () => () => {};
const notDismissed = () => true;

interface PermissionBannerProps {
	permissionRequest: {
		requestId: string;
		options: PermissionOption[];
		selectedOptionId?: string;
		isCancelled?: boolean;
		isActive?: boolean;
	};
	/** Callback to approve a permission request */
	onApprovePermission?: (
		requestId: string,
		optionId: string,
	choice?: PermissionScopeChoice,
) => Promise<void>;
	onOptionSelected?: (optionId: string) => void;
	/** I544 P3: set on a Kiro tab's cards; says why Kiro asks until Got it. */
	kiroHint?: KiroAskHint;
}

export function PermissionBanner({
	permissionRequest,
	onApprovePermission,
	onOptionSelected,
	kiroHint,
}: PermissionBannerProps) {
	const logger = getLogger();

	const isSelected = permissionRequest.selectedOptionId !== undefined;
	const isCancelled = permissionRequest.isCancelled === true;
	const isActive = permissionRequest.isActive !== false;

	// Kiro V3 (S5): a persistent option with a scope offer opens a scope step
	// first. Hooks run before the early return below.
	const [scoping, setScoping] = useState<PermissionOption | null>(null);
	// I545: the option that opened the scope step, so Back can focus it.
	const backToOptionId = useRef<string | null>(null);
	// I544 P3: a subscribed snapshot, so Got it hides the line on every card.
	const hintDismissed = useSyncExternalStore(
		kiroHint ? kiroHint.store.subscribe : noSubscribe,
		kiroHint ? kiroHint.store.isDismissed : notDismissed,
	);

	if (!isActive || isSelected || isCancelled) return null;

	const send = (option: PermissionOption, choice?: PermissionScopeChoice) => {
		if (onOptionSelected) {
			onOptionSelected(option.optionId);
		}
		if (onApprovePermission) {
			if (choice) {
				void onApprovePermission(permissionRequest.requestId, option.optionId, choice);
			} else {
				void onApprovePermission(permissionRequest.requestId, option.optionId);
			}
		} else {
			logger.warn(
				"Cannot handle permission response: missing onApprovePermission callback",
			);
		}
	};

	if (scoping?.scopeOffer) {
		return (
			<PermissionScopeStep
				option={scoping}
				offer={scoping.scopeOffer}
				onConfirm={(choice) => send(scoping, choice)}
				onBack={() => {
					backToOptionId.current = scoping.optionId;
					setScoping(null);
				}}
			/>
		);
	}

	const row = (
		<PermissionOptionRow
			options={permissionRequest.options}
			backToOptionId={backToOptionId}
			onSelect={(option) => {
				if (option.scopeOffer) {
					setScoping(option);
					return;
				}
				send(option);
			}}
		/>
	);
	if (!kiroHint) return row;
	const text = kiroHintText(kiroHint, permissionRequest.options);
	// I544 P5: while Auto-allow is on, a held line explains a card the user
	// didn't expect, so Got it doesn't hide it.
	const held = kiroHint.ask === "askRule" || kiroHint.ask === "protectedPath";
	const ignoresDismissal = held && kiroHint.autoAllowOn === true;
	if (text === "" || (hintDismissed && !ignoresDismissal)) return row;
	return (
		<>
			{row}
			<KiroAskHintLine hint={kiroHint} text={text} showGotIt={!ignoresDismissal} />
		</>
	);
}

/**
 * I544 P5: the line's text, picked from Kiro's measured reason. The "turn on
 * Auto-allow" clause shows only while it is off and the card offers a
 * one-time allow (what Auto-allow answers with); while it is on, a card with
 * no one-time allow says why Auto-allow left it. Pure.
 */
export function kiroHintText(hint: KiroAskHint, options: readonly PermissionOption[]): string {
	const on = hint.autoAllowOn === true;
	const hasOnce = options.some((o) => o.kind === "allow_once");
	const clause = !on && hasOnce;
	const parts: string[] = [];
	switch (hint.ask) {
		case "askRule":
			return t("chat.permission.kiroHint.askRule");
		case "protectedPath":
			return t("chat.permission.kiroHint.protectedPath");
		case "spawn":
			parts.push(t("chat.permission.kiroHint.spawn"));
			if (clause) parts.push(t("chat.permission.kiroHint.turnOnAutoAllow"));
			break;
		case "notSaveable":
			parts.push(t("chat.permission.kiroHint.notSaveable"));
			if (clause) parts.push(t("chat.permission.kiroHint.turnOnAutoAllow"));
			break;
		case "kiroOwn":
			parts.push(t("chat.permission.kiroHint.kiroOwn"));
			if (clause) parts.push(t("chat.permission.kiroHint.turnOnAutoAllow"));
			break;
		case "other":
			if (clause) parts.push(t("chat.permission.kiroHint.turnOnAutoAllow"));
			break;
		default: {
			// I544 delta: an Always allow that can only last this chat doesn't
			// stop the asks in the next chat, so the line doesn't offer it.
			const hasAlways = options.some(
				(o) => o.kind === "allow_always" && o.alwaysLastsOneChat !== true,
			);
			parts.push(t("chat.permission.kiroHint.noRule"), t(kiroHintSentenceKey(hint.variant, hasAlways)));
			if (clause) parts.push(t("chat.permission.kiroHint.orTurnOnAutoAllow"));
		}
	}
	if (on && !hasOnce) parts.push(t("chat.permission.kiroHint.noAllowOnce"));
	return parts.join(" ");
}

/**
 * I544 P3: why Kiro asks, under a waiting Kiro card's options. Owns the I545
 * focus return, so an answer, cancel or settle while focus is on its link
 * or Got it puts focus back in the composer. Got it moves focus to the
 * card's first option before the line unmounts.
 */
function KiroAskHintLine({ hint, text, showGotIt }: { hint: KiroAskHint; text: string; showGotIt: boolean }) {
	const lineRef = useRef<HTMLDivElement>(null);
	useRefocusComposerOnUnmount(lineRef);
	return (
		<div ref={lineRef} className="agent-client-permission-scope-note agent-client-permission-kiro-hint">
			{`${text} `}
			<a href={docsUrl(KIRO_PERMISSION_DOCS_PATH)} target="_blank" rel="noopener">
				{t("chat.permission.kiroHint.howToStop")}
			</a>
			{showGotIt && (
				<>
					{" · "}
					<button
						type="button"
						className="agent-client-permission-kiro-hint-dismiss"
						onClick={() => {
							hint.store.dismiss();
							lineRef.current?.previousElementSibling?.querySelector<HTMLElement>("button")?.focus();
						}}
					>
						{t("chat.permission.kiroHint.gotIt")}
					</button>
				</>
			)}
		</div>
	);
}

function kiroHintSentenceKey(variant: KiroAskHintVariant, hasAlways: boolean) {
	if (variant === "helper") {
		return hasAlways ? "chat.permission.kiroHint.helper" : "chat.permission.kiroHint.helperNoAlways";
	}
	if (variant === "default") {
		return hasAlways ? "chat.permission.kiroHint.default" : "chat.permission.kiroHint.defaultNoAlways";
	}
	return hasAlways ? "chat.permission.kiroHint.own" : "chat.permission.kiroHint.ownNoAlways";
}

/** True when nothing in the element's document has focus (it fell to <body>). */
function focusIsOnBody(el: HTMLElement): boolean {
	const active = el.ownerDocument.activeElement;
	return active === null || active === el.ownerDocument.body;
}

/**
 * I545: when the row or the scope step unmounts while focus is inside it (an
 * answer, Back, the approve or reject command, a cancel or a settle), focus
 * would fall to <body>. Return it to this tab's composer, as the Jump to
 * latest pill does (I358). `scheduleViewRefocus` skips a hidden tab, a
 * detached container and focus that has moved on, and uses the container's
 * own window (popouts). Runs in a layout-effect cleanup, while the focused
 * control is still in the DOM.
 */
function useRefocusComposerOnUnmount(ref: RefObject<HTMLElement>): void {
	useLayoutEffect(() => {
		const el = ref.current;
		return () => {
			if (!el || !el.contains(el.ownerDocument.activeElement)) return;
			scheduleViewRefocus(el.closest<HTMLElement>(".agent-client-chat-view-container"));
		};
	}, []);
}

interface PermissionOptionRowProps {
	options: PermissionOption[];
	backToOptionId: MutableRefObject<string | null>;
	onSelect: (option: PermissionOption) => void;
}

function PermissionOptionRow({ options, backToOptionId, onSelect }: PermissionOptionRowProps) {
	const rowRef = useRef<HTMLDivElement>(null);
	useRefocusComposerOnUnmount(rowRef);

	// I545: after Back, focus the option that opened the scope step. A layout
	// effect, so it lands before the scope step's scheduled refocus frame,
	// which then skips. Only when focus fell to <body>.
	useLayoutEffect(() => {
		const row = rowRef.current;
		const optionId = backToOptionId.current;
		backToOptionId.current = null;
		if (!row || optionId === null || !focusIsOnBody(row)) return;
		const target = Array.from(row.querySelectorAll<HTMLElement>("[data-option-id]")).find(
			(el) => el.dataset.optionId === optionId,
		);
		target?.focus();
	}, []);

	return (
		<div ref={rowRef} className="agent-client-message-permission-request">
			{options.map((option) => (
				<PermissionOptionButton
					key={option.optionId}
					option={option}
					onSelect={() => onSelect(option)}
				/>
			))}
		</div>
	);
}

interface PermissionScopeStepProps {
	option: PermissionOption;
	offer: PermissionScopeOffer;
	onConfirm: (choice: PermissionScopeChoice) => void;
	onBack: () => void;
}

/**
 * Kiro V3 (S5, option a): how long a persistent choice lasts, and what it
 * covers. Defaults: this vault, and the exact command. "This vault" is saved by
 * Kiro outside the vault (per-workspace permissions file); "everywhere" is
 * deliberately not offered from a click.
 */
function PermissionScopeStep({ option, offer, onConfirm, onBack }: PermissionScopeStepProps) {
	const [scope, setScope] = useState<PermissionScopeChoice["scope"]>(
		offer.workspace ? "workspace" : "session",
	);
	// I544 D2 (reversed 12/28): start on the exact command, because a saved
	// shell pattern also lets matching commands write any file with `>`
	// (Kiro doesn't check redirect targets, K22). The pattern stays one click
	// away, with that fact on the Always allow step.
	const [match, setMatch] = useState<PermissionScopeChoice["match"]>("exact");
	const name = useRef(`acp-scope-${Math.random().toString(36).slice(2)}`).current;
	const stepRef = useRef<HTMLDivElement>(null);
	useRefocusComposerOnUnmount(stepRef);

	// I545: on open, focus the checked radio of the first group (I547: a
	// scope offer always has a group). A layout effect, so it lands
	// before the option row's scheduled refocus frame, which then skips. Only
	// when focus fell to <body>, so it never takes focus from another control.
	useLayoutEffect(() => {
		const step = stepRef.current;
		if (!step || !focusIsOnBody(step)) return;
		const firstGroup = step.querySelector(".agent-client-permission-scope-group");
		const radio = firstGroup?.querySelector<HTMLInputElement>("input:checked");
		radio?.focus();
	}, []);

	return (
		<div ref={stepRef} className="agent-client-message-permission-request agent-client-permission-scope">
			{offer.workspace && (
				<fieldset className="agent-client-permission-scope-group">
					<legend>{t("chat.permission.rememberFor")}</legend>
					<label>
						<input
							type="radio"
							name={`${name}-scope`}
							checked={scope === "workspace"}
							onChange={() => setScope("workspace")}
						/>
						{t("chat.permission.thisVault")}
					</label>
					<label>
						<input
							type="radio"
							name={`${name}-scope`}
							checked={scope === "session"}
							onChange={() => setScope("session")}
						/>
						{t("chat.permission.thisChatOnly")}
					</label>
				</fieldset>
			)}
			{offer.pattern !== undefined && (
				<fieldset className="agent-client-permission-scope-group">
					<legend>{t("chat.permission.appliesTo")}</legend>
					<label>
						<input
							type="radio"
							name={`${name}-match`}
							checked={match === "exact"}
							onChange={() => setMatch("exact")}
						/>
						{t("chat.permission.exactCommand")} <code>{offer.resource}</code>
					</label>
					<label>
						<input
							type="radio"
							name={`${name}-match`}
							checked={match === "pattern"}
							aria-describedby={option.kind === "allow_always" ? `${name}-pattern-note` : undefined}
							onChange={() => setMatch("pattern")}
						/>
						{t("chat.permission.patternCommands")} <code>{offer.pattern}</code>
					</label>
					{option.kind === "allow_always" && (
						<div id={`${name}-pattern-note`} className="agent-client-permission-scope-note">
							{t("chat.permission.patternWritesFiles")}
						</div>
					)}
				</fieldset>
			)}
			{scope === "workspace" && (
				<div className="agent-client-permission-scope-note">{t("chat.permission.vaultNote")}</div>
			)}
			<div className="agent-client-permission-scope-actions">
				<button
					type="button"
					className={`agent-client-permission-option agent-client-permission-kind-${option.kind}`}
					onClick={() => onConfirm({ scope, match: offer.pattern !== undefined ? match : "exact" })}
				>
					<span className="agent-client-permission-option-label">{option.name}</span>
				</button>
				<button type="button" className="agent-client-permission-option" onClick={onBack}>
					<span className="agent-client-permission-option-label">{t("chat.permission.back")}</span>
				</button>
			</div>
		</div>
	);
}

interface PermissionOptionButtonProps {
	option: PermissionOption;
	onSelect: () => void;
}

function PermissionOptionButton({
	option,
	onSelect,
}: PermissionOptionButtonProps) {
	const buttonRef = useRef<HTMLButtonElement>(null);

	// The option name can be very long (e.g. "Always Allow Bash(<long
	// command>), Read(<glob>)"). The label span is CSS-truncated so the
	// button never overflows a narrow sidebar; reveal the full text on hover
	// with Obsidian's setTooltip — the sanctioned themed-tooltip mechanism,
	// consistent with TabBar / ChatHeader / SettingsTab (not a raw `title`).
	const tooltip = option.name;
	useEffect(() => {
		if (buttonRef.current) {
			setTooltip(buttonRef.current, tooltip);
		}
	}, [tooltip]);

	return (
		<button
			ref={buttonRef}
			data-option-id={option.optionId}
			className={`agent-client-permission-option ${option.kind ? `agent-client-permission-kind-${option.kind}` : ""}`}
			onClick={onSelect}
		>
			<span className="agent-client-permission-option-label">
				{option.name}
			</span>
		</button>
	);
}
