/**
 * [[Claude Code sub-agent tabs]] §1: the parent keeps each mirror helper's
 * history (the updates that already arrive on its connection), bounded, so
 * a tab opened later can show what the child did.
 *
 * One instance per connection, owned by the parent's handler. No React, no
 * Obsidian, no I/O: items in, items out. The items are raw ACP
 * `session/update` params, replayed into the tab's own handler.
 */

/** Per child: at most this many items. */
export const CHILD_HISTORY_MAX_ITEMS = 1000;
/** Per child: at most this many characters (text length, else update JSON length). */
export const CHILD_HISTORY_MAX_CHARS = 2_000_000;
/** Per connection: at most this many characters across all children. */
export const CHILD_HISTORY_TOTAL_CHARS = 20_000_000;

/** The kinds a child's history keeps (§1); everything else is dropped. */
const KEPT = new Set([
	"tool_call",
	"tool_call_update",
	"agent_message_chunk",
	"agent_thought_chunk",
	"plan",
	"session_message",
	"session_message_chunk",
]);

/** A raw update as the wire sent it (`params.update`). */
export interface ChildUpdate {
	sessionUpdate: string;
	[key: string]: unknown;
}

interface Item {
	update: ChildUpdate;
	chars: number;
}

interface History {
	items: Item[];
	chars: number;
	dropped: number;
	startedAt: number;
	fromReplay: boolean;
	/** When the child last reported `idle` (for the total's drop order); null while working. */
	endedAt: number | null;
	savedTakeDropped: number | null;
}

export interface ChildHistoryFacts {
	startedAt: number;
	fromReplay: boolean;
	/** Items the bounds dropped so far. */
	dropped: number;
	/**
	 * Code review r2 N1: `dropped` when a tab that saves last took this
	 * history in this process; null when none has.
	 */
	savedTakeDropped: number | null;
}

export interface TakenHistory extends ChildHistoryFacts {
	items: ChildUpdate[];
}

export function isKeptKind(kind: string): boolean {
	return KEPT.has(kind);
}

function textOf(u: ChildUpdate): string | null {
	if (u.sessionUpdate !== "agent_message_chunk" && u.sessionUpdate !== "agent_thought_chunk") {
		return null;
	}
	const content = u.content as { type?: unknown; text?: unknown } | undefined;
	return content?.type === "text" && typeof content.text === "string" ? content.text : null;
}

function messageIdOf(u: ChildUpdate): string | null {
	return typeof u.messageId === "string" ? u.messageId : null;
}

function sizeOf(u: ChildUpdate): number {
	const text = textOf(u);
	if (text !== null) return text.length;
	return JSON.stringify(u).length;
}

export class ChildHistories {
	private histories = new Map<string, History>();
	private total = 0;

	/** §1 Starts: at the child's first link (live, or replayed during a parent load). */
	start(childId: string, now: number, fromReplay: boolean): void {
		if (this.histories.has(childId)) return;
		this.histories.set(childId, {
			items: [],
			chars: 0,
			dropped: 0,
			startedAt: now,
			fromReplay,
			endedAt: null,
			savedTakeDropped: null,
		});
	}

	has(childId: string): boolean {
		return this.histories.has(childId);
	}

	/** The child reported `idle` (`at`), or works again (null). */
	markEnded(childId: string, at: number | null): void {
		const h = this.histories.get(childId);
		if (h) h.endedAt = at;
	}

	/** §1 Keeps: one update, coalescing a text chunk into the last item. */
	append(childId: string, update: ChildUpdate): void {
		const h = this.histories.get(childId);
		if (!h || !KEPT.has(update.sessionUpdate)) return;
		const text = textOf(update);
		const last = h.items[h.items.length - 1];
		if (
			text !== null &&
			last &&
			last.update.sessionUpdate === update.sessionUpdate &&
			messageIdOf(last.update) === messageIdOf(update) &&
			textOf(last.update) !== null
		) {
			const merged = textOf(last.update)! + text;
			last.update = {
				...last.update,
				content: { ...(last.update.content as object), type: "text", text: merged },
			};
			last.chars += text.length;
		} else {
			h.items.push({ update, chars: sizeOf(update) });
		}
		const added = text !== null ? text.length : h.items[h.items.length - 1].chars;
		h.chars += added;
		this.total += added;
		this.trimChild(h);
		this.trimTotal(childId);
	}

	private trimChild(h: History): void {
		while (
			h.items.length > 0 &&
			(h.items.length > CHILD_HISTORY_MAX_ITEMS || h.chars > CHILD_HISTORY_MAX_CHARS)
		) {
			const gone = h.items.shift()!;
			h.chars -= gone.chars;
			this.total -= gone.chars;
			h.dropped++;
		}
	}

	/**
	 * §1 Total: drop whole histories of idle children (earliest end first);
	 * when every child works, the oldest items of the largest history.
	 * A dropped history keeps its facts and its drop count.
	 */
	private trimTotal(appendedTo: string): void {
		while (this.total > CHILD_HISTORY_TOTAL_CHARS) {
			let victim: History | null = null;
			for (const [id, h] of this.histories) {
				if (h.endedAt === null || h.items.length === 0 || id === appendedTo) continue;
				if (!victim || (victim.endedAt ?? 0) > h.endedAt) victim = h;
			}
			if (victim) {
				victim.dropped += victim.items.length;
				this.total -= victim.chars;
				victim.items = [];
				victim.chars = 0;
				continue;
			}
			let largest: History | null = null;
			for (const h of this.histories.values()) {
				if (h.items.length > 0 && (!largest || h.chars > largest.chars)) largest = h;
			}
			if (!largest) return;
			const gone = largest.items.shift()!;
			largest.chars -= gone.chars;
			this.total -= gone.chars;
			largest.dropped++;
		}
	}

	/** §2: what a tab replays, in order (a copy). */
	take(childId: string): TakenHistory | null {
		const h = this.histories.get(childId);
		if (!h) return null;
		return {
			items: h.items.map((i) => i.update),
			dropped: h.dropped,
			startedAt: h.startedAt,
			fromReplay: h.fromReplay,
			savedTakeDropped: h.savedTakeDropped,
		};
	}

	facts(childId: string): ChildHistoryFacts | null {
		const h = this.histories.get(childId);
		return h
			? { startedAt: h.startedAt, fromReplay: h.fromReplay, dropped: h.dropped, savedTakeDropped: h.savedTakeDropped }
			: null;
	}

	/** Code review r2 N1: a tab that saves took the history at this drop count. */
	noteSavedTake(childId: string, dropped: number): void {
		const h = this.histories.get(childId);
		if (h) h.savedTakeDropped = dropped;
	}

	/** §1 Cleared: where the child is unlinked. */
	clear(childIds: Iterable<string>): void {
		for (const id of childIds) {
			const h = this.histories.get(id);
			if (!h) continue;
			this.total -= h.chars;
			this.histories.delete(id);
		}
	}

	clearAll(): void {
		this.histories.clear();
		this.total = 0;
	}

	/** For tests and the hot-path bench. */
	totalChars(): number {
		return this.total;
	}
}
