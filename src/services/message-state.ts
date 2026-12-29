/**
 * Pure functions for message state updates.
 *
 * These functions are extracted from useMessages to keep the hook thin
 * and to allow independent testing. They handle message array transformations
 * for streaming updates, tool call management, and permission state.
 */

import type {
	ChatMessage,
	ContentTiming,
	DiffContent,
	ReviewFile,
	MessageContent,
	ActivePermission,
	PermissionOption,
	SystemNoteKind,
	ToolCallStatus,
	TurnEndKind,
} from "../types/chat";
import type { SessionUpdate, WorkingEndKind } from "../types/session";
import { stripInjectedPromptText } from "./message-sender";
import { GAP_STAMP_THRESHOLD_MS } from "../utils/time-fields";
import { isPassThroughRow } from "../resolvers/notify-row";
import { fileUriToPath } from "../utils/link-extract";
import { t } from "../i18n";

// ============================================================================
// Types
// ============================================================================

/** Tool call content type extracted for type safety */
export type ToolCallMessageContent = Extract<
	MessageContent,
	{ type: "tool_call" }
>;

/**
 * A tool-call upsert as it arrives: status is optional, as in ACP (I356).
 * A missing status keeps the row's existing one; a new row gets pending.
 */
export type ToolCallUpsert = Omit<ToolCallMessageContent, "status"> & {
	status?: ToolCallStatus;
};

// ============================================================================
// Times (Chat Timestamps)
// ============================================================================

/**
 * Clock input for one applied update. The hook reads the clock once per
 * flush and passes it in, so these functions stay pure and give the same
 * result when React calls an updater twice.
 */
export interface UpdateTiming {
	/** Clock time of the flush this update is applied in (epoch ms). */
	now: number;
	/**
	 * The turn's last live update before this one arrived, attached when it
	 * was queued; null when there is none (no live turn).
	 */
	lastUpdateBefore: number | null;
}

/** Times resolved for one update. `at` is null for replayed history. */
export interface ItemTimes {
	at: number | null;
	gapBefore: boolean;
	/** The flush's clock, for `timestamp` when `at` is unknown. */
	now: number;
}

function itemTimes(
	update: SessionUpdate,
	timing: UpdateTiming | undefined,
): ItemTimes | undefined {
	if (!timing) return undefined;
	if (update.replayed) return { at: null, gapBefore: false, now: timing.now };
	const gapBefore =
		timing.lastUpdateBefore !== null &&
		timing.now - timing.lastUpdateBefore > GAP_STAMP_THRESHOLD_MS;
	return { at: timing.now, gapBefore, now: timing.now };
}

/** Time fields for a newly created content item. */
function stampNew(times: ItemTimes | undefined): ContentTiming {
	return times ? { arrivedAt: times.at, gapBefore: times.gapBefore } : {};
}

/** The time fields an item already has, to keep across a replace. */
function keepTiming(item: MessageContent): ContentTiming {
	const out: ContentTiming = {};
	if (item.arrivedAt !== undefined) out.arrivedAt = item.arrivedAt;
	if (item.gapBefore !== undefined) out.gapBefore = item.gapBefore;
	return out;
}

function messageDate(times: ItemTimes | undefined): Date {
	return times ? new Date(times.at ?? times.now) : new Date();
}

function isFinished(status: ToolCallStatus | undefined): boolean {
	return status === "completed" || status === "failed";
}

/** A call's own request-to-answer time, when both ends are known. */
function waitBetween(
	requestedAt: number | null | undefined,
	answeredAt: number | null | undefined,
): number | null {
	if (typeof requestedAt !== "number" || typeof answeredAt !== "number") {
		return null;
	}
	return Math.max(0, answeredAt - requestedAt);
}

// ============================================================================
// Tool Call Merge
// ============================================================================

/**
 * Merge new tool call content into existing tool call.
 * Preserves existing values when new values are undefined.
 */
export function mergeToolCallContent(
	existing: ToolCallMessageContent,
	update: ToolCallUpsert,
	/** Flush time (null for replayed); undefined from callers without a clock. */
	at?: number | null,
): ToolCallMessageContent {
	// Merge content arrays
	let mergedContent = existing.content || [];
	if (update.content !== undefined) {
		const newContent = update.content || [];

		// If new content contains diff, replace all old diffs
		const hasDiff = newContent.some((item) => item.type === "diff");
		if (hasDiff) {
			mergedContent = mergedContent.filter(
				(item) => item.type !== "diff",
			);
		}

		// I459 C2: content items are the tool's latest result, not a log.
		// An update with at least one content item replaces the row's
		// content items; diffs and terminals keep their own rules, and an
		// update with none keeps the row's (spec Decision 6).
		const hasResultItem = newContent.some((item) => item.type === "content");
		if (hasResultItem) {
			mergedContent = mergedContent.filter(
				(item) => item.type !== "content",
			);
		}

		// I255: a terminal is identified by its terminalId. Agents (Kiro V3)
		// re-send the same terminal item on each tool_call_update; appending
		// it again rendered the output twice. Keep the first occurrence.
		const seenTerminals = new Set(
			mergedContent.flatMap((item) =>
				item.type === "terminal" ? [item.terminalId] : [],
			),
		);
		const additions = newContent.filter((item) => {
			if (item.type !== "terminal") return true;
			if (seenTerminals.has(item.terminalId)) return false;
			seenTerminals.add(item.terminalId);
			return true;
		});

		mergedContent = [...mergedContent, ...additions];
	}

	const merged: ToolCallMessageContent = {
		...existing,
		toolCallId: update.toolCallId,
		title: update.title !== undefined ? update.title : existing.title,
		kind: update.kind !== undefined ? update.kind : existing.kind,
		// I356: an update with no status keeps the existing one.
		status: update.status !== undefined ? update.status : existing.status,
		content: mergedContent,
		locations:
			update.locations !== undefined
				? update.locations
				: existing.locations,
		rawInput:
			update.rawInput !== undefined &&
			Object.keys(update.rawInput).length > 0
				? update.rawInput
				: existing.rawInput,
		rawOutput:
			update.rawOutput !== undefined &&
			Object.keys(update.rawOutput).length > 0
				? update.rawOutput
				: existing.rawOutput,
		permissionRequest:
			update.permissionRequest !== undefined
				? update.permissionRequest
				: existing.permissionRequest,
	};
	// b3 §6: the spawn request's task, set by the request row and kept by
	// every later update of the call.
	if (update.spawnTask !== undefined) merged.spawnTask = update.spawnTask;
	// I549: the review row's files, filled by applyUpsertToolCall before this.
	if (update.reviewFiles !== undefined) merged.reviewFiles = update.reviewFiles;
	// I544 P3: every Kiro request row sets it, so a re-ask replaces it; an
	// update without one keeps it.
	if (update.kiroTurnApproval !== undefined) merged.kiroTurnApproval = update.kiroTurnApproval;
	// I544 P5: the same for why Kiro asks.
	if (update.kiroAsk !== undefined) merged.kiroAsk = update.kiroAsk;
	// [[Claude Code Helpers]] §3: an existing asker is kept; a row first made
	// by the parent's own path takes the update's.
	if (!existing.askedBy && update.askedBy) merged.askedBy = update.askedBy;

	// Permission times live on the call itself, because permissionRequest is
	// replaced whole on every merge. An update without them keeps the old.
	// `waitMs` sums the call's finished waits, so an agent that asks twice on
	// one call keeps the first wait and opens a new one.
	if (update.requestedAt !== undefined) {
		merged.requestedAt = update.requestedAt;
		delete merged.answeredAt;
	}
	// An answer closes the open wait and adds it to the total. A repeated
	// answer, with no wait open, changes nothing. A call the turn end closed
	// keeps the wait it was closed with, as it keeps its endedAt.
	if (update.answeredAt !== undefined && typeof merged.answeredAt !== "number") {
		merged.answeredAt = update.answeredAt;
		// I503: an answer seen after a rejoin reopened the call still counts.
		const stretch =
			existing.interrupted && !existing.reopened
				? null
				: waitBetween(merged.requestedAt, update.answeredAt);
		if (stretch !== null) merged.waitMs = (merged.waitMs ?? 0) + stretch;
	}

	// endedAt is set once, on the first completed or failed status, and never
	// cleared. A call the turn-end closer already ended keeps its endedAt; an
	// interrupted call is ended only by the reopened branch below (I503).
	if (
		at !== undefined &&
		!existing.interrupted &&
		typeof existing.endedAt !== "number" &&
		isFinished(update.status)
	) {
		merged.endedAt = at;
	}
	// I503: a call a rejoin reopened ends on its first finished status. With
	// a wait open at the close, the wait after the close is unknown, so it
	// gets no end time and shows its status only.
	if (existing.reopened && isFinished(update.status)) {
		delete merged.interrupted;
		delete merged.reopened;
		const waitOpen =
			typeof existing.requestedAt === "number" &&
			typeof existing.answeredAt !== "number";
		if (!waitOpen && typeof at === "number") merged.endedAt = at;
	}
	return merged;
}

// ============================================================================
// Message Array Update Functions (for batching)
// ============================================================================

/**
 * I185 — join two streamed text fragments across a block boundary.
 *
 * Raw concatenation is only correct for contiguous stream fragments
 * (mid-sentence chunks of the same block). When a non-text update (tool
 * call, plan) interleaved between two text chunks, the second chunk is a
 * new block: gluing it mid-line destroys line-anchored markdown (a2ui
 * fences, headings, lists — a live ```a2ui fence rendered as raw prose).
 * This join guarantees a paragraph boundary ("\n\n") without stacking
 * extra blank lines when the fragments already carry newlines.
 */
export function joinAtBlockBoundary(a: string, b: string): string {
	if (a === "" || b === "") return a + b;
	const trailing = /\n*$/.exec(a)?.[0].length ?? 0;
	const leading = /^\n*/.exec(b)?.[0].length ?? 0;
	const missing = Math.max(0, 2 - trailing - leading);
	return a + "\n".repeat(missing) + b;
}

/**
 * Apply a "last assistant message" update to the messages array.
 * Creates a new assistant message if needed.
 *
 * `atBlockBoundary` (I185): the incoming text/thought chunk is known to
 * start a new block (a non-text update interleaved since the last text
 * chunk), so merging into an existing item must preserve a paragraph
 * boundary instead of raw-concatenating.
 */
export function applyUpdateLastMessage(
	prev: ChatMessage[],
	content: MessageContent,
	atBlockBoundary = false,
	times?: ItemTimes,
): ChatMessage[] {
	if (prev.length === 0 || prev[prev.length - 1].role !== "assistant") {
		const newMessage: ChatMessage = {
			id: crypto.randomUUID(),
			role: "assistant",
			content: [{ ...content, ...stampNew(times) }],
			timestamp: messageDate(times),
		};
		return [...prev, newMessage];
	}

	return [...prev.slice(0, -1), mergeIntoMessage(prev[prev.length - 1], content, atBlockBoundary, times)];
}

/**
 * Merge a content item into an assistant message, as the streaming apply
 * does: text and thoughts join the message's item of their type, a plan
 * replaces its plan, anything else is pushed. Returns a new message with a
 * new content array; `message` is never changed.
 */
function mergeIntoMessage(
	message: ChatMessage,
	content: MessageContent,
	atBlockBoundary: boolean,
	times?: ItemTimes,
): ChatMessage {
	const updatedMessage = { ...message, content: [...message.content] };

	if (content.type === "text" || content.type === "agent_thought") {
		const existingContentIndex = updatedMessage.content.findIndex(
			(c) => c.type === content.type,
		);
		if (existingContentIndex >= 0) {
			const existingContent =
				updatedMessage.content[existingContentIndex];
			if (
				existingContent.type === "text" ||
				existingContent.type === "agent_thought"
			) {
				// Spread the existing item so its arrival time survives.
				updatedMessage.content[existingContentIndex] = {
					...keepTiming(existingContent),
					type: content.type,
					text: atBlockBoundary
						? joinAtBlockBoundary(
								existingContent.text,
								content.text,
							)
						: existingContent.text + content.text,
				};
			}
		} else {
			updatedMessage.content.push({ ...content, ...stampNew(times) });
		}
	} else {
		const existingIndex = updatedMessage.content.findIndex(
			(c) => c.type === content.type,
		);
		if (existingIndex >= 0) {
			// A plan update replaces the plan but keeps its arrival time.
			updatedMessage.content[existingIndex] = {
				...content,
				...keepTiming(updatedMessage.content[existingIndex]),
			};
		} else {
			updatedMessage.content.push({ ...content, ...stampNew(times) });
		}
	}

	return updatedMessage;
}

/**
 * Apply a replayed `user_message_chunk` (I222 / I228) — the trust boundary
 * where agent-replayed user text enters message state.
 *
 * The agent replays the prompt it received, so the text carries every block
 * the plugin injected around the user's words. The chunk is joined onto the
 * current user message's text and the result is re-stripped with
 * `stripInjectedPromptText`. Re-stripping the joined text (not the chunk
 * alone) removes a block whose halves arrived in separate chunks: an
 * incomplete block never matches, so it waits for its closing half. Kiro V3
 * `<attached_file>` blocks come back as file chips.
 */
export function applyReplayedUserChunk(
	prev: ChatMessage[],
	chunk: string,
	times?: ItemTimes,
	/** b3: the replayed message's ID, used when the chunk starts a message. */
	messageId?: string,
): ChatMessage[] {
	const last = prev[prev.length - 1];
	const current =
		last?.role === "user"
			? last.content.find(
					(c): c is Extract<MessageContent, { type: "text" }> =>
						c.type === "text",
				)
			: undefined;
	// URIs of chips already on this message: they let the strip recognise a
	// Claude `<context ref>` block whose mention arrived in an earlier chunk,
	// and drop a second chip for the same note (I268).
	const chipUris = new Set(
		last?.role === "user"
			? last.content.flatMap((c) =>
					c.type === "resource_link" ? [c.uri] : [],
				)
			: [],
	);
	const { text, links } = stripInjectedPromptText(
		(current?.text ?? "") + chunk,
		chipUris,
	);

	let next = prev;
	if (current) {
		// Replace the text block in place (it already holds earlier chunks).
		next = [
			...prev.slice(0, -1),
			{
				...last,
				content: last.content.map((c) =>
					c === current ? { type: "text" as const, text } : c,
				),
			},
		];
	} else if (text) {
		next = applyUpdateUserMessage(prev, { type: "text", text }, times, messageId);
	}
	for (const link of links) {
		if (chipUris.has(link.uri)) continue;
		chipUris.add(link.uri);
		next = applyUpdateUserMessage(next, link, times, messageId);
	}
	return next;
}

/**
 * Apply a "last user message" update to the messages array.
 * Creates a new user message if needed. Used for session/load history replay.
 */
export function applyUpdateUserMessage(
	prev: ChatMessage[],
	content: MessageContent,
	times?: ItemTimes,
	/** The new message's ID when one starts (b3 §2 step 5). */
	messageId?: string,
): ChatMessage[] {
	if (prev.length === 0 || prev[prev.length - 1].role !== "user") {
		const newMessage: ChatMessage = {
			id: messageId ?? crypto.randomUUID(),
			role: "user",
			content: [content],
			timestamp: messageDate(times),
			// A prompt rebuilt from the agent's history has no known send time.
			...(times && { sentAt: times.at }),
		};
		return [...prev, newMessage];
	}

	const lastMessage = prev[prev.length - 1];
	const updatedMessage = { ...lastMessage };

	if (content.type === "text") {
		const existingContentIndex = updatedMessage.content.findIndex(
			(c) => c.type === "text",
		);
		if (existingContentIndex >= 0) {
			const existingContent =
				updatedMessage.content[existingContentIndex];
			if (existingContent.type === "text") {
				updatedMessage.content[existingContentIndex] = {
					type: "text",
					text: existingContent.text + content.text,
				};
			}
		} else {
			updatedMessage.content.push(content);
		}
	} else if (content.type === "resource_link") {
		// A message can carry several file chips; each one is kept (I222 a3).
		updatedMessage.content = [...updatedMessage.content, content];
	} else {
		const existingIndex = updatedMessage.content.findIndex(
			(c) => c.type === content.type,
		);
		if (existingIndex >= 0) {
			updatedMessage.content[existingIndex] = content;
		} else {
			updatedMessage.content.push(content);
		}
	}

	return [...prev.slice(0, -1), updatedMessage];
}

/**
 * Apply a tool call upsert to the messages array.
 * If a tool call with the given ID exists, merges. Otherwise creates new message.
 */
export function applyUpsertToolCall(
	prev: ChatMessage[],
	upsert: ToolCallUpsert,
	toolCallIndex: Map<string, number>,
	times?: ItemTimes,
	/**
	 * I549: the live turn's prompt or engine-turn anchor id, read once per
	 * flush; bounds the same-file scan of a Review changes fill.
	 */
	livePromptId?: string | null,
): ChatMessage[] {
	const at = times?.at;
	const content =
		upsert.reviewFiles
			? {
					...upsert,
					// A row shown under another session does no lookup, but lists each path once.
					reviewFiles: upsert.askedBy
						? reviewDiffsFor([], upsert.reviewFiles, toolCallIndex)
						: fillReviewFiles(prev, upsert, toolCallIndex, livePromptId),
				}
			: upsert;
	// O(1) lookup via index
	const messageIdx = toolCallIndex.get(content.toolCallId);
	if (messageIdx !== undefined && messageIdx < prev.length) {
		const message = prev[messageIdx];
		const hasTarget = message.content.some(
			(c) =>
				c.type === "tool_call" && c.toolCallId === content.toolCallId,
		);
		if (hasTarget) {
			const updatedMessage = {
				...message,
				content: message.content.map((c) => {
					if (
						c.type === "tool_call" &&
						c.toolCallId === content.toolCallId
					) {
						return mergeToolCallContent(c, content, at);
					}
					return c;
				}),
			};
			const result = [...prev];
			result[messageIdx] = updatedMessage;
			return result;
		}
	}

	// Fallback: linear scan (index miss or stale index)
	let found = false;
	const updated = prev.map((message, idx) => {
		const hasTarget = message.content.some(
			(c) =>
				c.type === "tool_call" && c.toolCallId === content.toolCallId,
		);
		if (!hasTarget) return message;
		found = true;
		toolCallIndex.set(content.toolCallId, idx); // Fix stale index
		return {
			...message,
			content: message.content.map((c) => {
				if (
					c.type === "tool_call" &&
					c.toolCallId === content.toolCallId
				) {
					return mergeToolCallContent(c, content, at);
				}
				return c;
			}),
		};
	});

	if (found) return updated;

	// Not found: create new message and register in index.
	// I356: `pending` only when a row is created for an id not seen before.
	const status = content.status ?? "pending";
	const created: ToolCallMessageContent = {
		...content,
		status,
		...stampNew(times),
	};
	if (times) {
		created.startedAt = times.at;
		if (isFinished(status)) created.endedAt = times.at;
	}
	const wait = waitBetween(content.requestedAt, content.answeredAt);
	if (wait !== null) created.waitMs = wait;
	toolCallIndex.set(content.toolCallId, prev.length);
	return [
		...prev,
		{
			id: crypto.randomUUID(),
			role: "assistant" as const,
			content: [created],
			timestamp: messageDate(times),
		},
	];
}

// ============================================================================
// Review changes fill (I549)
// ============================================================================

/** A diff path compared as a plain path: `file://` decoded, `/` slashes, no `/` before a drive letter. */
function comparablePath(path: string): string {
	return fileUriToPath(path).replace(/\\/g, "/").replace(/^\/([A-Za-z]:)/, "$1");
}

/** Kiro's first update on a Replace in File row: a diff with nothing in it. */
function isPlaceholderDiff(d: DiffContent): boolean {
	return d.path === "" && !d.oldText && !d.newText;
}

function realDiffs(call: ToolCallMessageContent): DiffContent[] {
	return (call.content ?? []).filter(
		(c): c is DiffContent => c.type === "diff" && !isPlaceholderDiff(c),
	);
}

/** Message index of a tool call: the index entry when it still matches, else a scan. */
function findCallIndex(
	prev: ChatMessage[],
	toolCallId: string,
	toolCallIndex: Map<string, number>,
): number {
	const hit = toolCallIndex.get(toolCallId);
	const has = (i: number) =>
		prev[i]?.content.some((c) => c.type === "tool_call" && c.toolCallId === toolCallId);
	if (hit !== undefined && has(hit)) return hit;
	for (let i = 0; i < prev.length; i++) if (has(i)) return i;
	return -1;
}

/** Still waiting on the answer: open, and not closed by a turn end unless a rejoin reopened it. */
function isOpenAtAsk(call: ToolCallMessageContent): boolean {
	if (call.status !== "pending" && call.status !== "in_progress") return false;
	if (call.interrupted && !call.reopened) return false;
	return !call.askedBy;
}

/**
 * The diffs each reviewed file has in this transcript (I549 step 3), one
 * entry per path in Kiro's order: the named rows' diffs for that path, plus,
 * in the live turn only, every other row still open at the ask with a diff
 * for the same path, in transcript order and each call once. Entries Kiro
 * repeats for one path (one per edit) merge into the first. Read only;
 * never touches the index.
 */
export function reviewDiffsFor(
	prev: ChatMessage[],
	files: readonly ReviewFile[],
	toolCallIndex: Map<string, number>,
	livePromptId?: string | null,
): ReviewFile[] {
	let start = -1;
	if (livePromptId) {
		for (let i = prev.length - 1; i >= 0; i--) {
			if (prev[i].id === livePromptId) {
				start = i;
				break;
			}
		}
	}
	const groups = new Map<string, { file: ReviewFile; named: string[] }>();
	for (const file of files) {
		const key = comparablePath(file.path);
		const group = groups.get(key);
		if (group) {
			if (file.toolCallId) group.named.push(file.toolCallId);
		} else {
			groups.set(key, { file, named: file.toolCallId ? [file.toolCallId] : [] });
		}
	}
	return [...groups.entries()].map(([target, { file, named }]) => {
		const found = new Map<string, { at: number; diffs: DiffContent[] }>();
		for (const id of named) {
			const at = findCallIndex(prev, id, toolCallIndex);
			if (at < 0) continue;
			for (const c of prev[at].content) {
				if (c.type !== "tool_call" || c.toolCallId !== id) continue;
				const all = realDiffs(c);
				// A call that edits several files gives this file its own diffs.
				const own = all.filter((d) => comparablePath(d.path) === target);
				// No match (a path format mismatch): keep the diffs no other reviewed file claims.
				const unclaimed = all.filter((d) => !groups.has(comparablePath(d.path)));
				found.set(id, { at, diffs: own.length > 0 ? own : unclaimed });
			}
		}
		if (start >= 0) {
			for (let i = start + 1; i < prev.length; i++) {
				for (const c of prev[i].content) {
					if (c.type !== "tool_call" || found.has(c.toolCallId) || !isOpenAtAsk(c)) continue;
					const same = realDiffs(c).filter((d) => comparablePath(d.path) === target);
					if (same.length > 0) found.set(c.toolCallId, { at: i, diffs: same });
				}
			}
		}
		const diffs = [...found.values()].sort((x, y) => x.at - y.at).flatMap((f) => f.diffs);
		const rest: ReviewFile = file.toolCallId ? { path: file.path, toolCallId: file.toolCallId } : { path: file.path };
		return diffs.length > 0 ? { ...rest, diffs } : rest;
	});
}

/** Fill a review upsert's files; on the merge path a file never loses diffs it already shows. */
function fillReviewFiles(
	prev: ChatMessage[],
	upsert: ToolCallUpsert,
	toolCallIndex: Map<string, number>,
	livePromptId?: string | null,
): ReviewFile[] {
	const filled = reviewDiffsFor(prev, upsert.reviewFiles ?? [], toolCallIndex, livePromptId);
	const at = findCallIndex(prev, upsert.toolCallId, toolCallIndex);
	const existing =
		at >= 0
			? prev[at].content.find(
					(c): c is ToolCallMessageContent => c.type === "tool_call" && c.toolCallId === upsert.toolCallId,
				)?.reviewFiles
			: undefined;
	if (!existing) return filled;
	return filled.map((f) => {
		const key = comparablePath(f.path);
		const had = existing.find((e) => comparablePath(e.path) === key)?.diffs;
		return had && had.length > (f.diffs?.length ?? 0) ? { ...f, diffs: had } : f;
	});
}

/**
 * Rebuild the tool call index from a messages array.
 */
export function rebuildToolCallIndex(
	messages: ChatMessage[],
	toolCallIndex: Map<string, number>,
): void {
	toolCallIndex.clear();
	messages.forEach((msg, msgIdx) => {
		for (const c of msg.content) {
			if (c.type === "tool_call") {
				toolCallIndex.set(c.toolCallId, msgIdx);
			}
		}
	});
}

/**
 * Cross-update stream memory for block-boundary detection (I185).
 *
 * The messages array alone cannot distinguish "contiguous fragment of the
 * same text block" from "new block after an interleaved tool call": a
 * tool_call_update mutates an existing item in place, leaving the text item
 * positionally unchanged. The caller owns one tracker per stream (same
 * lifetime as the toolCallIndex) and threads it through applySingleUpdate.
 */
export interface StreamContinuity {
	lastApplied: "agent_text" | "agent_thought" | "other" | null;
	/** I429: the output ID of the last text or thought chunk applied, or null. */
	lastOutputId: string | null;
}

export function createStreamContinuity(): StreamContinuity {
	return { lastApplied: null, lastOutputId: null };
}

/**
 * I429: the index of the assistant message whose open text or thought block
 * a chunk of `type` may continue past the rows after it: walk back over
 * trailing pass-through rows (another session's message, a helper's row);
 * when at least one was passed and the message before them is an assistant
 * message holding an item of `type`, return its index. Otherwise null.
 *
 * The caller adds the continuity check: the last chunk applied must have
 * been this same kind, so the block is the one still streaming.
 */
export function findOpenBlockBehindRows(
	prev: readonly ChatMessage[],
	type: "text" | "agent_thought",
): number | null {
	let i = prev.length - 1;
	while (i >= 0 && isPassThroughRow(prev[i])) i--;
	if (i === prev.length - 1 || i < 0) return null;
	const message = prev[i];
	if (message.role !== "assistant") return null;
	return message.content.some((c) => c.type === type) ? i : null;
}

/**
 * Apply a text or thought chunk. I429: a chunk that continues the block in
 * progress joins it even when rows from other sessions arrived after it;
 * the rows stay below the block.
 */
function applyStreamChunk(
	prev: ChatMessage[],
	content: { type: "text" | "agent_thought"; text: string },
	kind: "agent_text" | "agent_thought",
	continuity: StreamContinuity | undefined,
	times: ItemTimes | undefined,
	outputId: string | undefined,
): ChatMessage[] {
	const before = continuity?.lastApplied ?? null;
	const beforeOutput = continuity?.lastOutputId ?? null;
	const atBoundary = continuity !== undefined && before !== null && before !== kind;
	if (continuity) {
		continuity.lastApplied = kind;
		continuity.lastOutputId = outputId ?? null;
	}
	// Amendment 1: a chunk from a new model output (both IDs known and
	// different) never continues past rows. The ID decides nothing else.
	const newOutput =
		outputId !== undefined && beforeOutput !== null && outputId !== beforeOutput;
	if (before === kind && !newOutput) {
		const i = findOpenBlockBehindRows(prev, content.type);
		if (i !== null) {
			const next = prev.slice();
			next[i] = mergeIntoMessage(prev[i], content, false, times);
			return next;
		}
	}
	return applyUpdateLastMessage(prev, content, atBoundary, times);
}

/**
 * Apply a single session update to the messages array.
 * Returns the same array reference if no change (session-level updates).
 *
 * `continuity` (optional, I185): mutable per-stream tracker enabling
 * paragraph-boundary insertion when text chunks resume after a non-text
 * update. Omitting it preserves legacy raw concatenation.
 */
export function applySingleUpdate(
	prev: ChatMessage[],
	update: SessionUpdate,
	toolCallIndex: Map<string, number>,
	continuity?: StreamContinuity,
	/**
	 * Chat Timestamps: the flush's clock and the update's attached last-update
	 * time. Omitted by callers that keep no times; then no time field is set.
	 */
	timing?: UpdateTiming,
	/** I549: the live turn's prompt id (see applyUpsertToolCall). */
	livePromptId?: string | null,
): ChatMessage[] {
	const times = itemTimes(update, timing);
	switch (update.type) {
		case "agent_message_chunk":
			return applyStreamChunk(
				prev,
				{ type: "text", text: update.text },
				"agent_text",
				continuity,
				times,
				update.outputId,
			);
		case "agent_thought_chunk":
			return applyStreamChunk(
				prev,
				{ type: "agent_thought", text: update.text },
				"agent_thought",
				continuity,
				times,
				update.outputId,
			);
		case "user_message_chunk":
			if (continuity) continuity.lastApplied = "other";
			return applyReplayedUserChunk(prev, update.text, times, update.messageId);
		case "tool_call":
		case "tool_call_update":
			if (continuity) continuity.lastApplied = "other";
			return applyUpsertToolCall(
				prev,
				{
					type: "tool_call",
					toolCallId: update.toolCallId,
					title: update.title,
					// I356: missing stays missing; the upsert decides.
					status: update.status,
					kind: update.kind,
					content: update.content,
					locations: update.locations,
					rawInput: update.rawInput,
					rawOutput: update.rawOutput,
					permissionRequest: update.permissionRequest,
					requestedAt: update.requestedAt,
					answeredAt: update.answeredAt,
					...(update.askedBy ? { askedBy: update.askedBy } : {}),
					...(update.type === "tool_call" && update.spawnTask
						? { spawnTask: update.spawnTask }
						: {}),
					...(update.type === "tool_call" && update.reviewFiles
						? { reviewFiles: update.reviewFiles }
						: {}),
					...(update.type === "tool_call" && update.kiroTurnApproval !== undefined
						? { kiroTurnApproval: update.kiroTurnApproval }
						: {}),
					...(update.type === "tool_call" && update.kiroAsk !== undefined
						? { kiroAsk: update.kiroAsk }
						: {}),
				},
				toolCallIndex,
				times,
				livePromptId,
			);
		case "plan":
			if (continuity) continuity.lastApplied = "other";
			return applyUpdateLastMessage(
				prev,
				{
					type: "plan",
					entries: update.entries,
				},
				false,
				times,
			);
		default:
			// Session-level updates don't modify message content and don't
			// break text-block continuity.
			return prev;
	}
}

// ============================================================================
// Turn End (Chat Timestamps)
// ============================================================================

/** What the hook knows at a turn end, read synchronously before the write. */
export interface TurnEndWrite {
	/** The live turn's prompt (`livePromptId`). */
	promptId: string;
	/** The turn-end owner's clock read. */
	now: number;
	/** Null: no end stamp (an unreported end); open calls still close. */
	kind: TurnEndKind | null;
	/** Time during the turn when at least one permission was pending. */
	waitMs: number;
}

/**
 * Write a turn's end onto its prompt and close the turn's tool calls that
 * are still open. Pure; the hook calls it at every way a turn ends.
 *
 * A closed call keeps the endedAt it already had and is marked
 * `interrupted`, which wins at render: a later `completed` or `failed` may
 * change its status but not its endedAt. A call whose permission was
 * cancelled with no answer counts as open whatever status cancelAll gave
 * it, and its wait runs to its end.
 *
 * Returns the same array when the prompt isn't in it.
 */
export function applyTurnEnd(
	prev: ChatMessage[],
	write: TurnEndWrite,
): ChatMessage[] {
	// The live prompt is near the end, so search backward.
	let idx = -1;
	for (let i = prev.length - 1; i >= 0; i--) {
		if (prev[i].id === write.promptId) {
			idx = i;
			break;
		}
	}
	if (idx < 0) return prev;
	const next = prev.slice();
	const promptMessage = prev[idx];
	const sentAt =
		typeof promptMessage.sentAt === "number" ? promptMessage.sentAt : null;
	// A turn whose end was never reported (replaced by a new `turnId`,
	// [[Agent-Spawned Sessions]] §3) gets no stamp; its calls still close.
	if (write.kind !== null) {
		next[idx] = {
			...promptMessage,
			turnEndedAt: write.now,
			turnEndKind: write.kind,
			turnWaitMs: write.waitMs,
			turnMs:
				sentAt === null
					? null
					: Math.max(0, write.now - sentAt - write.waitMs),
		};
	}
	for (let i = idx + 1; i < next.length; i++) {
		const message = next[i];
		let changed = false;
		const content = message.content.map((c) => {
			if (c.type !== "tool_call") return c;
			if (isOpenCall(c)) {
				changed = true;
				return closeCall(c, write.now);
			}
			// I503: the reopen lasts only while the turn is live in this tab.
			if (c.reopened) {
				changed = true;
				const rest = { ...c };
				delete rest.reopened;
				return rest;
			}
			return c;
		});
		if (changed) next[i] = { ...message, content };
	}
	return next;
}

function isOpenCall(c: ToolCallMessageContent): boolean {
	if (c.interrupted) return false;
	// b3 §1: a helper's request shown here belongs to the helper's turn.
	if (c.askedBy) return false;
	if (c.status === "pending" || c.status === "in_progress") return true;
	return (
		c.permissionRequest?.isCancelled === true &&
		typeof c.answeredAt !== "number"
	);
}

function closeCall(
	c: ToolCallMessageContent,
	now: number,
): ToolCallMessageContent {
	const endedAt = typeof c.endedAt === "number" ? c.endedAt : now;
	const closed: ToolCallMessageContent = { ...c, endedAt, interrupted: true };
	// A wait still open at the end runs to the end, on top of earlier waits.
	if (typeof c.requestedAt === "number" && typeof c.answeredAt !== "number") {
		closed.waitMs =
			(c.waitMs ?? 0) + Math.max(0, endedAt - c.requestedAt);
	}
	return closed;
}

// ============================================================================
// System Rows ([[Agent-Spawned Sessions]] §11)
// ============================================================================

/** I503: the anchor of an engine turn, carrying the engine's turnId. */
export function createTurnAnchor(
	id: string,
	turnId: string,
	text: string,
	at: number,
): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind: "engine_turn", text, turnId }],
		timestamp: new Date(at),
		sentAt: at,
	};
}

/**
 * I503: a rejoin continues the turn of `anchor.id`. The anchor reads live
 * again (its end fields go), and the calls after it that the close
 * interrupted, or that the saved transcript still shows pending or
 * in progress (a save that landed before the close's end), reopen: a
 * running one stays interrupted (no time shown) until its first
 * finished status, which `mergeToolCallContent` turns into its end; one whose
 * finish already arrived (the adopt queue) shows its status with no time.
 * A call closed by a cancelled permission, or another session's request,
 * stays closed. When the anchor is gone, `anchor` is appended.
 */
export function reopenTurnAnchor(
	prev: ChatMessage[],
	anchor: ChatMessage,
): ChatMessage[] {
	const idx = prev.findIndex((m) => m.id === anchor.id);
	if (idx < 0) return [...prev, anchor];
	const next = prev.slice();
	const live = { ...prev[idx] };
	delete live.turnEndedAt;
	delete live.turnEndKind;
	delete live.turnWaitMs;
	delete live.turnMs;
	next[idx] = live;
	for (let i = idx + 1; i < next.length; i++) {
		const message = next[i];
		let changed = false;
		const content = message.content.map((c) => {
			if (c.type !== "tool_call" || c.askedBy) return c;
			if (!c.interrupted) {
				// I503 review M1: a transcript saved before the close's end
				// landed still shows the call running. The plugin hasn't seen
				// it since, so it gets the same no-time state as one the
				// close interrupted; its first finish ends it.
				if (c.status !== "pending" && c.status !== "in_progress") return c;
				changed = true;
				return { ...c, interrupted: true, reopened: true };
			}
			if (c.permissionRequest?.isCancelled === true && typeof c.answeredAt !== "number") {
				return c;
			}
			changed = true;
			return reopenCall(c);
		});
		if (changed) next[i] = { ...message, content };
	}
	return next;
}

/**
 * I503 review M1: a restored transcript has no live turn, so no call in it
 * is reopened (a save can land before the turn end cleared the flag). A
 * reuse sets it again. Returns the same array when nothing changed.
 */
export function clearReopenedCalls(messages: ChatMessage[]): ChatMessage[] {
	let next: ChatMessage[] | null = null;
	for (let i = 0; i < messages.length; i++) {
		const message = messages[i];
		if (!message.content.some((c) => c.type === "tool_call" && c.reopened)) continue;
		next ??= messages.slice();
		next[i] = {
			...message,
			content: message.content.map((c) => {
				if (c.type !== "tool_call" || !c.reopened) return c;
				const rest = { ...c };
				delete rest.reopened;
				return rest;
			}),
		};
	}
	return next ?? messages;
}

function reopenCall(c: ToolCallMessageContent): ToolCallMessageContent {
	const out: ToolCallMessageContent = { ...c };
	if (isFinished(c.status)) {
		delete out.interrupted;
		delete out.endedAt;
		return out;
	}
	// The close ran a still-open wait to its end time; take that stretch back
	// out, since the wait after the close is unknown.
	if (
		typeof c.requestedAt === "number" &&
		typeof c.answeredAt !== "number" &&
		typeof c.endedAt === "number"
	) {
		const wait = Math.max(0, (c.waitMs ?? 0) - Math.max(0, c.endedAt - c.requestedAt));
		if (wait > 0) out.waitMs = wait;
		else delete out.waitMs;
	}
	delete out.endedAt;
	out.reopened = true;
	return out;
}

/** A `system_note` row. The text is already rendered through `t()`. */
export function createSystemNote(
	id: string,
	noteKind: SystemNoteKind,
	text: string,
	at: number,
	turnId?: string,
): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind, text, ...(turnId !== undefined ? { turnId } : {}) }],
		timestamp: new Date(at),
		sentAt: at,
	};
}

/**
 * b3 §8 working row ("Session ‹name› is working in this tab's Kiro
 * process."). I420 part 1 §4: `text` keeps the full sentence (export and
 * older builds read it); the session's ID and the name written into it are
 * stored too, so the row can make the name a link.
 */
export function createWorkingHereNote(
	id: string,
	workingSessionId: string,
	label: string,
	at: number,
): ChatMessage {
	return {
		id,
		role: "system",
		content: [
			{
				type: "system_note",
				noteKind: "session_working_here",
				text: t("chat.messages.sessionWorkingHere", { name: label }),
				helperSessionId: workingSessionId,
				helperLabel: label,
			},
		],
		timestamp: new Date(at),
		sentAt: at,
	};
}

/** I500: the sentence each way a working row's turn can end. */
export const WORKING_ENDED_KEYS = {
	stopped: "chat.messages.sessionWorkingStopped",
	finished: "chat.messages.sessionWorkingFinished",
	ended: "chat.messages.sessionWorkingEnded",
	error: "chat.messages.sessionWorkingError",
	process_ended: "chat.messages.sessionWorkingProcessEnded",
} as const satisfies Record<WorkingEndKind, string>;

/** I500: a stored `workingEnded` this build knows, else null. */
export function readWorkingEnd(value: unknown): WorkingEndKind | null {
	return typeof value === "string" && Object.prototype.hasOwnProperty.call(WORKING_ENDED_KEYS, value)
		? (value as WorkingEndKind)
		: null;
}

/**
 * I500: `messages` with working row `rowId` rewritten to say how its turn
 * ended: same ID, place and time, kind `session_working_ended`, the session's
 * ID and name kept so the name still opens that chat. The same array when
 * no `session_working_here` row has that ID (a new chat in the tab, a row
 * already rewritten).
 */
export function endWorkingRow(
	messages: ChatMessage[],
	rowId: string,
	ended: WorkingEndKind,
): ChatMessage[] {
	const index = messages.findIndex((m) => m.id === rowId);
	if (index < 0) return messages;
	const row = messages[index];
	const item = row.content[0];
	if (
		row.role !== "system" ||
		row.content.length !== 1 ||
		item?.type !== "system_note" ||
		item.noteKind !== "session_working_here"
	) {
		return messages;
	}
	const label = item.helperLabel ?? item.helperSessionId ?? "";
	const next = messages.slice();
	next[index] = {
		...row,
		content: [
			{
				type: "system_note",
				noteKind: "session_working_ended",
				workingEnded: ended,
				text: t(WORKING_ENDED_KEYS[ended], { name: label }),
				...(item.helperSessionId !== undefined ? { helperSessionId: item.helperSessionId } : {}),
				...(item.helperLabel !== undefined ? { helperLabel: item.helperLabel } : {}),
			},
		],
	};
	return next;
}

/**
 * Whether the chat already says this row. Walking back from its end:
 *
 * - I499: over turn anchors (`engine_turn` rows, which a rejoin writes
 *   after its row) alone, the next message is a `noteKind` row with this
 *   exact text.
 * - I518: with `turnId` given, the walk may also cross the turn's own
 *   output (assistant messages), rows from outside the turn
 *   (`isPassThroughRow`: messages from other sessions, helper rows) and the
 *   adopt's `queue_dropped` row, when every anchor crossed starts `turnId`
 *   and the earlier row was written in `turnId` too.
 *
 * A user message, any other row, or an anchor of another turn (or with no
 * turn) after output means something changed since, so the row is written
 * again. A non-string saved `turnId` never matches.
 */
export function repeatsLastRow(
	messages: readonly ChatMessage[],
	noteKind: SystemNoteKind,
	text: string,
	turnId?: string,
): boolean {
	let crossedOutput = false;
	let otherTurn = turnId === undefined;
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i];
		if (m.role === "user") return false;
		if (m.role !== "system") {
			if (otherTurn) return false;
			crossedOutput = true;
			continue;
		}
		const item = m.content[0];
		if (m.content.length !== 1 || item === undefined) return false;
		if (item.type === "system_note" && item.noteKind === "engine_turn") {
			if (item.turnId !== turnId) {
				if (crossedOutput) return false;
				otherTurn = true;
			}
			continue;
		}
		if (item.type === "system_note" && item.noteKind === noteKind && item.text === text) {
			if (!crossedOutput) return true;
			return !otherTurn && item.turnId === turnId;
		}
		if (isPassThroughRow(m) || (item.type === "system_note" && item.noteKind === "queue_dropped")) {
			if (otherTurn) return false;
			crossedOutput = true;
			continue;
		}
		return false;
	}
	return false;
}

/**
 * [[Claude Code Helpers]] §3: close the listed children's open calls in this
 * transcript, recording how (`endedBy`). A call already finished or closed
 * is left. Returns the same array when nothing changed.
 */
export function closeChildCalls(
	prev: ChatMessage[],
	childIds: readonly string[],
	endedBy: "stopped" | "open",
	now: number,
): ChatMessage[] {
	if (childIds.length === 0) return prev;
	const ids = new Set(childIds);
	let next: ChatMessage[] | null = null;
	for (let i = 0; i < prev.length; i++) {
		const message = prev[i];
		let changed = false;
		const content = message.content.map((c) => {
			if (c.type !== "tool_call" || !c.askedBy || !ids.has(c.askedBy)) return c;
			if (c.interrupted) return c;
			const open =
				c.status === "pending" ||
				c.status === "in_progress" ||
				(c.permissionRequest?.isCancelled === true && typeof c.answeredAt !== "number");
			if (!open) return c;
			changed = true;
			return { ...closeCall(c, now), endedBy };
		});
		if (changed) {
			next ??= prev.slice();
			next[i] = { ...message, content };
		}
	}
	return next ?? prev;
}

/**
 * [[Claude Code Helpers]] §4: what one ACP session-message update carries,
 * resolved by the hook (the label from its title rule).
 */
export interface SessionMessageRowInput {
	messageId: string;
	direction?: "from" | "to" | "other";
	peerSessionId?: string | null;
	/** The peer's name at arrival (unused for `other`). */
	label?: string;
	text?: string;
	appendText?: string;
	promptsTurn?: boolean;
	/** Sub-agent tabs §4: an anchor's start time, written on a new row. */
	sentAt?: number;
}

/**
 * §4: upsert one message row keyed by `messageId` (searched backward). The
 * direction and label are set by the first update that names them and
 * kept; `text` replaces, `appendText` streams onto it. An update for an unknown ID with no direction and no content
 * writes nothing. Returns the same array when nothing changed.
 */
export function upsertSessionMessageRow(
	prev: ChatMessage[],
	u: SessionMessageRowInput,
	at: number,
): ChatMessage[] {
	let idx = -1;
	for (let i = prev.length - 1; i >= 0; i--) {
		const c = prev[i].content[0];
		if (c?.type === "session_notification" && c.messageId === u.messageId) {
			idx = i;
			break;
		}
	}
	if (idx < 0) {
		const hasContent = (u.text ?? "") !== "" || (u.appendText ?? "") !== "";
		if (!u.direction && !hasContent) return prev;
		const text = u.text !== undefined ? u.text : (u.appendText ?? "");
		const row: ChatMessage = {
			id: `msg:${u.messageId}`,
			role: "system",
			content: [
				{
					type: "session_notification",
					callerSessionId: u.peerSessionId ?? null,
					senderLabel: u.label ?? "",
					severity: null,
					text: u.text !== undefined && u.appendText ? text + u.appendText : text,
					notifyId: null,
					messageId: u.messageId,
					...(u.direction ? { direction: u.direction } : {}),
					...(u.promptsTurn ? { promptsTurn: true } : {}),
				},
			],
			timestamp: new Date(at),
			...(u.sentAt !== undefined ? { sentAt: u.sentAt } : {}),
		};
		return [...prev, row];
	}
	const message = prev[idx];
	const c = message.content[0];
	if (c?.type !== "session_notification") return prev;
	const nextItem = { ...c };
	let changed = false;
	if (!c.direction && u.direction) {
		nextItem.direction = u.direction;
		nextItem.callerSessionId = u.peerSessionId ?? null;
		nextItem.senderLabel = u.label ?? "";
		changed = true;
	}
	if (u.text !== undefined && u.text !== c.text) {
		nextItem.text = u.text;
		changed = true;
	}
	if (u.appendText) {
		// A chunk streams onto the message's text, as an agent chunk does.
		nextItem.text = nextItem.text + u.appendText;
		changed = true;
	}
	if (u.promptsTurn && !c.promptsTurn) {
		nextItem.promptsTurn = true;
		changed = true;
	}
	const addSentAt = u.sentAt !== undefined && typeof message.sentAt !== "number";
	if (!changed && !addSentAt) return prev;
	const next = prev.slice();
	next[idx] = {
		...message,
		content: [nextItem, ...message.content.slice(1)],
		...(addSentAt ? { sentAt: u.sentAt } : {}),
	};
	return next;
}

/**
 * Sub-agent tabs §4: a mirror turn that ended with no anchor row closes the
 * tab's open calls the way {@link applyTurnEnd} does after a prompt.
 * Returns the same array when nothing was open.
 */
export function closeOpenCalls(prev: ChatMessage[], now: number): ChatMessage[] {
	let next: ChatMessage[] | null = null;
	for (let i = 0; i < prev.length; i++) {
		const message = prev[i];
		if (!message.content.some((c) => c.type === "tool_call" && isOpenCall(c))) continue;
		next ??= prev.slice();
		next[i] = {
			...message,
			content: message.content.map((c) => (c.type === "tool_call" && isOpenCall(c) ? closeCall(c, now) : c)),
		};
	}
	return next ?? prev;
}

/** The fields of a `session_notification` row, as written. */
export interface NotifyRow {
	callerSessionId: string | null;
	senderLabel: string;
	severity: string | null;
	text: string;
	notifyId: string | null;
}

/**
 * Append a notify row (§4). Deduped by `notifyId` when it has one; a notify
 * without one is never deduped. Returns the same array for a duplicate.
 */
export function appendNotifyRow(
	prev: ChatMessage[],
	row: NotifyRow,
	id: string,
	at: number,
): ChatMessage[] {
	if (
		row.notifyId !== null &&
		prev.some(
			(m) =>
				m.role === "system" &&
				m.content[0]?.type === "session_notification" &&
				m.content[0].notifyId === row.notifyId,
		)
	) {
		return prev;
	}
	return [
		...prev,
		{
			id,
			role: "system",
			content: [{ type: "session_notification", ...row }],
			timestamp: new Date(at),
		},
	];
}

// ============================================================================
// Permission Helper Functions
// ============================================================================

/**
 * Deactivate every active permission request in the transcript (I174).
 *
 * Used by the stop/interrupt path: `PermissionManager.cancelAll()` emits its
 * `isActive: false` cancellation through the batched update queue, but the
 * interrupt wipes that queue (`discardPendingTurn` / `clearPendingUpdates`),
 * so the cancellation could be lost and the stale block kept
 * `hasActivePermission` stuck true — killing the inactive→active transition
 * that fires permission notifications for the rest of the session. Applying
 * the deactivation directly to the messages source of truth makes Stop
 * deterministic regardless of queue timing.
 *
 * Returns the same array reference when nothing was active (no re-render).
 *
 * [[Pending approvals when a chat clears]] §3: a restored transcript passes
 * `keep` (this client's manager holds the request) and
 * `markCancelled: false`, because the plugin can't know the outcome of a
 * request no manager here holds: its row shows with no buttons, without a
 * "cancelled" claim.
 */
export function cancelActivePermissions(
	messages: ChatMessage[],
	keep?: (requestId: string) => boolean,
	options: {
		markCancelled?: boolean;
		/**
		 * [[Claude Code Helpers]] §6: keep a helper's request block while the
		 * manager still holds it (parent Stop leaves it answerable). I546:
		 * every waiting row is active, so the check is per request, not per
		 * asker; a parent's own row is never kept this way.
		 */
		keepAskedBy?: (askedBy: string, requestId: string) => boolean;
	} = {},
): ChatMessage[] {
	const markCancelled = options.markCancelled ?? true;
	let changed = false;
	const next = messages.map((message) => {
		let msgChanged = false;
		const content = message.content.map((block) => {
			if (
				block.type === "tool_call" &&
				block.permissionRequest?.isActive &&
				!keep?.(block.permissionRequest.requestId) &&
				!(block.askedBy && options.keepAskedBy?.(block.askedBy, block.permissionRequest.requestId))
			) {
				msgChanged = true;
				return {
					...block,
					permissionRequest: {
						...block.permissionRequest,
						isActive: false,
						...(markCancelled && { isCancelled: true }),
					},
				};
			}
			return block;
		});
		if (!msgChanged) return message;
		changed = true;
		return { ...message, content };
	});
	return changed ? next : messages;
}

/**
 * Find the active permission request from messages.
 */
export function findActivePermission(
	messages: ChatMessage[],
): ActivePermission | null {
	for (const message of messages) {
		for (const content of message.content) {
			if (content.type === "tool_call") {
				const permission = content.permissionRequest;
				if (permission?.isActive) {
					return {
						requestId: permission.requestId,
						toolCallId: content.toolCallId,
						options: permission.options,
					};
				}
			}
		}
	}
	return null;
}

/**
 * I546: every unanswered permission request with buttons, in transcript
 * order (each waiting request is active, so several can show at once).
 */
export function findWaitingPermissions(messages: ChatMessage[]): ActivePermission[] {
	const out: ActivePermission[] = [];
	for (const message of messages) {
		for (const content of message.content) {
			if (content.type !== "tool_call") continue;
			const permission = content.permissionRequest;
			if (permission?.isActive && !permission.selectedOptionId && !permission.isCancelled) {
				out.push({
					requestId: permission.requestId,
					toolCallId: content.toolCallId,
					options: permission.options,
				});
			}
		}
	}
	return out;
}

/**
 * Select an option from the available options based on preferred kinds.
 */
export function selectOption(
	options: PermissionOption[],
	preferredKinds: PermissionOption["kind"][],
	fallback?: (option: PermissionOption) => boolean,
): PermissionOption | undefined {
	for (const kind of preferredKinds) {
		const match = options.find((opt) => opt.kind === kind);
		if (match) return match;
	}
	if (fallback) {
		const fallbackOption = options.find(fallback);
		if (fallbackOption) return fallbackOption;
	}
	return options[0];
}
