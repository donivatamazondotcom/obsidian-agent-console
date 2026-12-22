/**
 * Helper-tab decisions ([[Agent-Spawned Sessions]] §1, §2 Label and
 * Marking, §4). Pure and total: no React, no Obsidian.
 */
import { t } from "../i18n";
import type { ChatMessage } from "../types/chat";
import type { SpawnedBy } from "../types/tab";

/** A session's short ID, as rows and labels show it. */
export function shortSessionId(id: string): string {
	return id.slice(0, 8);
}

export type EngineTitleDecision =
	| { kind: "apply"; title: string }
	| { kind: "skip" };

/**
 * Whether an engine title (a roster `title` or a titled
 * `session_info_update`) becomes the tab label and the record title. Only
 * in a tab with `spawnedBy`, never over a custom label or a record the
 * user renamed, and never for an empty or already-applied title.
 */
export function decideEngineTitle(input: {
	title: string | null | undefined;
	isHelperTab: boolean;
	labelIsCustom: boolean;
	recordMarked: boolean;
	lastApplied: string | null;
}): EngineTitleDecision {
	const title = input.title?.trim();
	if (!title) return { kind: "skip" };
	if (!input.isHelperTab || input.labelIsCustom || input.recordMarked) {
		return { kind: "skip" };
	}
	if (title === input.lastApplied) return { kind: "skip" };
	return { kind: "apply", title };
}

export type HelperOpenDecision =
	| { kind: "not-live" }
	| { kind: "open-tab" }
	| { kind: "switch"; attachInPlace: boolean };

/**
 * b3 §2, one tab per helper on every open path: a helper that isn't live
 * takes the ordinary open; a live one is switched to when a tab holds its
 * ID (attached in place first when that tab isn't attached to it), and
 * otherwise opens a tab in its parent's view.
 */
export function decideHelperOpen(input: {
	live: boolean;
	holder: { attachedToHelper: boolean } | null;
}): HelperOpenDecision {
	if (!input.live) return { kind: "not-live" };
	if (!input.holder) return { kind: "open-tab" };
	return { kind: "switch", attachInPlace: !input.holder.attachedToHelper };
}

/**
 * b3 §1 (T34): which helpers' engine titles the parent's view writes to
 * their records. A helper seen for the first time writes nothing (its link
 * record carries the title); a later, different, non-empty title for a
 * tab-less helper is written; a helper with a tab open writes nothing,
 * because its panel writes the title. Helpers no longer in the rows are
 * forgotten.
 */
export function collectHelperTitleWrites(
	seen: ReadonlyMap<string, string | null>,
	rows: ReadonlyArray<{ sessionId: string; title: string | null; tabless: boolean }>,
): { seen: Map<string, string | null>; writes: { sessionId: string; title: string }[] } {
	const next = new Map<string, string | null>();
	const writes: { sessionId: string; title: string }[] = [];
	for (const row of rows) {
		const title = row.title?.trim() ? row.title.trim() : null;
		const before = seen.get(row.sessionId);
		next.set(row.sessionId, title ?? before ?? null);
		if (before === undefined || title === null || title === before) continue;
		if (row.tabless) writes.push({ sessionId: row.sessionId, title });
	}
	return { seen: next, writes };
}

/**
 * The parent a helper tab's mark and banner name. While the parent tab is
 * open: its current label, as a button. Once it is gone: the label at link
 * time, as plain text.
 */
export function deriveHelperParent(
	spawnedBy: SpawnedBy,
	openParent: { label: string } | null,
): { label: string; open: boolean } {
	if (!openParent) return { label: spawnedBy.label, open: false };
	const label = openParent.label.trim() ? openParent.label : spawnedBy.label;
	return { label, open: true };
}

/** §4: the two lookups a sender label is resolved from. */
export interface SenderLabelLookups {
	/** The label of the tab holding the session (the §1 holder lookup). */
	tabLabel: (id: string) => string | null;
	/** The chat's title: deriveChatName in the panel (a saved title for a non-helper chat, else the helper title rule). */
	engineTitle: (id: string) => string | null;
}

/**
 * §4 sender label, resolved when the row is written: the tab label, else
 * the helper title (deriveHelperTitle), else the short ID; `unknown` when no caller is given.
 */
export function deriveSenderLabel(
	callerSessionId: string | null,
	lookup: SenderLabelLookups,
	unknown: string,
): string {
	if (!callerSessionId) return unknown;
	const tab = lookup.tabLabel(callerSessionId)?.trim();
	if (tab) return tab;
	const title = lookup.engineTitle(callerSessionId)?.trim();
	if (title) return title;
	return shortSessionId(callerSessionId);
}

/**
 * §1: the parent the attach-in-place "Stopped" row names: the holder tab's
 * label, else the parent's short ID; null when the parent is unknown.
 */
/**
 * [[Agent-Spawned Sessions]] §7: the parent tab's row after New chat, an
 * agent switch or a reload ended its process while helpers worked.
 */
export function helpersStoppedHereText(count: number): string {
	return count === 1
		? t("chat.messages.helpersStoppedHere_one")
		: t("chat.messages.helpersStoppedHere_other", { count });
}

export function helpersStoppedParentLabel(
	parentSessionId: string | null,
	holderLabel: string | null,
): string | null {
	if (holderLabel?.trim()) return holderLabel;
	return parentSessionId ? shortSessionId(parentSessionId) : null;
}

/**
 * §2 epoch guard: what an action that read the attachment epoch on entry
 * sees now. Null while the epoch is unchanged; otherwise whether the tab
 * runs a helper now ("started") or no longer does ("stopped").
 */
export function decideEpochStop(
	entry: { epoch: number },
	now: { epoch: number; attached: boolean },
): "started" | "stopped" | null {
	if (now.epoch === entry.epoch) return null;
	return now.attached ? "started" : "stopped";
}

/**
 * §2 Fork: Session History's fork action is disabled on the row of the
 * helper the tab runs on its parent's process. Other rows are unchanged.
 */
export function rowForkBlocked(
	sessionId: string,
	attachedHelperId: string | null,
): boolean {
	return attachedHelperId !== null && sessionId === attachedHelperId;
}

/**
 * §2 First send by the user: a user message the plugin sent carries a
 * `sentAt`; one a load replayed has none.
 */
export function hasSentUserMessage(messages: readonly ChatMessage[]): boolean {
	return messages.some(
		(m) => m.role === "user" && typeof m.sentAt === "number",
	);
}

/** The slice of a tab's client an action reads for the epoch guard. */
export interface EpochPort {
	getEpoch: () => number;
	isAttached: () => boolean;
}

/** What an action tells the tab when the guard stops it (§2 epoch guard). */
export type HelperActionName =
	| "newChat"
	| "newChatInDirectory"
	| "agentSwitch"
	| "reload"
	| "hardReload";

export interface EpochGuard {
	/** Null while the action is current, else why it must stop. */
	stop: () => "started" | "stopped" | null;
	/** The action dropped the attachment itself: take the new epoch. */
	rebase: () => void;
}

/** §2 epoch guard: read on entry, checked after every await. */
export function makeEpochGuard(port: EpochPort): EpochGuard {
	let entry = { epoch: port.getEpoch() };
	return {
		stop: () =>
			decideEpochStop(entry, {
				epoch: port.getEpoch(),
				attached: port.isAttached(),
			}),
		rebase: () => {
			entry = { epoch: port.getEpoch() };
		},
	};
}

export type HelperTabActionDecision = {
	kind: "open_new_tab" | "in_place";
	action: HelperActionName;
};

/**
 * b3 D6: in a helper tab, the panel menu's agent picks and New chat in
 * directory open a new tab, so no action erases what the helper is doing.
 * A helper tab is one attached as a helper, or one carrying `spawnedBy`
 * (attached or detached). A tab attached by §8 is a helper tab only when
 * `spawnedBy` is set; otherwise it keeps the in-place branch. `action` is
 * carried for the stop row and changes nothing.
 */
export function decideHelperTabAction(input: {
	attachedAsHelper: boolean;
	spawnedBy: boolean;
	/** [[Claude Code sub-agent tabs]] §4 Actions: a read-only tab, attached or restored. */
	readOnly?: boolean;
	action: HelperActionName;
}): HelperTabActionDecision {
	const helperTab = input.attachedAsHelper || input.spawnedBy || input.readOnly === true;
	return { kind: helperTab ? "open_new_tab" : "in_place", action: input.action };
}

/**
 * b3 D6 menu wording: in a helper tab the agent section is headed "New
 * chat with" with no check, and New chat in directory carries an "Opens a
 * new tab" note; elsewhere "Switch agent" with the current agent checked.
 * Returns i18n keys, so the menu stays the only place that renders.
 */
export function deriveAgentMenuSection(input: {
	helperTab: boolean;
	/** `indexOfCurrentAgent`: -1 when no agent matches. */
	currentAgentIndex: number;
}): {
	headingKey: "chat.menu.newChatWith" | "chat.menu.switchAgent";
	checkedIndex: number | null;
	directoryNoteKey: "chat.menu.opensNewTab" | null;
} {
	if (input.helperTab) {
		return {
			headingKey: "chat.menu.newChatWith",
			checkedIndex: null,
			directoryNoteKey: "chat.menu.opensNewTab",
		};
	}
	return {
		headingKey: "chat.menu.switchAgent",
		checkedIndex: input.currentAgentIndex >= 0 ? input.currentAgentIndex : null,
		directoryNoteKey: null,
	};
}

/**
 * b3 §2 "Opening a helper that isn't live": a record with `helperOf` that
 * is stale (`helperStale > helperSynced`) opens into a tab that loads it
 * from the engine with the replay shown, the record held as the fallback.
 * Any other record is an ordinary restore with the record on screen.
 */
export function decideNotLiveHelperOpen(input: {
	helperOf: string | undefined;
	stale: boolean;
}): { kind: "load-from-engine" } | { kind: "ordinary" } {
	if (input.helperOf !== undefined && input.stale) return { kind: "load-from-engine" };
	return { kind: "ordinary" };
}

/**
 * b3 §13: the helper a spawn tool call created, read from its saved
 * `rawOutput`: an object, or a string that parses as JSON to an object (a
 * replayed spawn), with a string `sessionId` and `relationshipRecorded ===
 * true` (the §1 link shape). Null for anything else; never throws.
 */
export function readHelperLink(rawOutput: unknown): string | null {
	let out: unknown = rawOutput;
	if (typeof out === "string") {
		try {
			out = JSON.parse(out);
		} catch {
			return null;
		}
	}
	if (typeof out !== "object" || out === null || Array.isArray(out)) return null;
	const rec = out as Record<string, unknown>;
	return typeof rec.sessionId === "string" && rec.relationshipRecorded === true
		? rec.sessionId
		: null;
}

/**
 * b3 §13: "Open helper" opens a live helper (§2) or its saved record; with
 * neither, it says the chat isn't saved on this computer.
 */
export function decideHelperLinkOpen(input: {
	live: boolean;
	hasRecord: boolean;
}): "open" | "not_saved" {
	return input.live || input.hasRecord ? "open" : "not_saved";
}

export type AskedByAnswer = "allowed" | "always_allowed" | "denied" | "cancelled";

/**
 * b3 §1 "Its row in the parent": the answer a helper's request row shows
 * once it is answered or settled; null while it waits.
 */
export function deriveAskedByAnswer(
	request:
		| {
				options: readonly { optionId: string; kind: string }[];
				selectedOptionId?: string;
				isCancelled?: boolean;
		  }
		| undefined,
): AskedByAnswer | null {
	if (!request) return null;
	if (request.isCancelled === true) return "cancelled";
	if (request.selectedOptionId === undefined) return null;
	const option = request.options.find((o) => o.optionId === request.selectedOptionId);
	const kind = option?.kind;
	if (kind === "allow_once") return "allowed";
	if (kind === "allow_always") return "always_allowed";
	if (kind === "reject_once" || kind === "reject_always") return "denied";
	return null;
}

/**
 * b4 §9: the one validator for a saved `spawnedBy`, run before the write
 * and at the restore edge. A fresh object with exactly the three facts, or
 * `undefined`. Absent is `undefined` with no call; anything else that isn't
 * an object with a non-empty `tabId` and string `sessionId` (empty allowed:
 * a parent with no session at link time) and `label` goes to `onInvalid`.
 */
export function parseSpawnedBy(
	raw: unknown,
	onInvalid: (raw: unknown) => void,
): SpawnedBy | undefined {
	if (raw === undefined) return undefined;
	if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
		const v = raw as Record<string, unknown>;
		if (
			typeof v.tabId === "string" &&
			v.tabId !== "" &&
			typeof v.sessionId === "string" &&
			typeof v.label === "string"
		) {
			return { tabId: v.tabId, sessionId: v.sessionId, label: v.label };
		}
	}
	onInvalid(raw);
	return undefined;
}

/**
 * b4 §9: a restored marked tab is a detached helper tab, so its helper ID
 * is seeded from the session it holds; the attach signal overwrites it.
 */
export function restoredHelperId(input: {
	spawnedBy: SpawnedBy | null | undefined;
	restoredSessionId: string | null | undefined;
}): string | null {
	if (!input.spawnedBy) return null;
	return input.restoredSessionId ? input.restoredSessionId : null;
}

/**
 * b4 §9 Hard reload (Decision 27): the reload wrapper's entry. An attached
 * tab refuses a hard reload and re-adopts on a soft one (b3); a hard reload
 * in a helper tab that isn't attached opens a new tab (D6); everything else
 * runs as before.
 */
export type ReloadEntry = "refuse" | "readopt" | "open_new_tab" | "continue";

export function decideReloadEntry(input: {
	hard: boolean;
	attached: boolean;
	helperTab: boolean;
}): ReloadEntry {
	if (input.attached) return input.hard ? "refuse" : "readopt";
	if (input.hard && input.helperTab) return "open_new_tab";
	return "continue";
}
