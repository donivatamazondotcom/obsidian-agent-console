/**
 * F15 — Rename Tab With AI: pure helpers for the side-session title request.
 *
 * The title is generated in a throwaway side session on the tab's existing
 * agent connection (see [[F15 Rename Tab With AI]]). These helpers build the
 * prompt from the LOCAL transcript (local-first) and parse the reply. They
 * never touch React, Obsidian, or ACP — the `acp/` side-title method and the
 * UI wiring consume them.
 */
import { AttachedSessionError } from "../utils/error-utils";
import type { ChatMessage } from "../types/chat";
import { stripContextBlocks } from "../resolvers/deriveTabLabel";
import { parseLeadingTitle } from "../utils/titleMarker";
import { decideAiRenameStart } from "../resolvers/ai-rename-start";
import {
	resolveClosesSessions,
	type ClosesSessionsInput,
} from "../resolvers/closes-sessions";
import type { AgentCapabilities, WakeOutcome } from "../types/session";

/** Default cap on the excerpt sent to the side session. */
export const DEFAULT_EXCERPT_CHARS = 4000;
/** How many of the latest turns to include after the first user message. */
export const DEFAULT_TAIL_TURNS = 6;
/** Hard cap on an applied AI title. */
export const MAX_AI_TITLE_CHARS = 60;

interface ExcerptOptions {
	maxChars?: number;
	tailTurns?: number;
}

/** Visible user/agent text of a message, with injected context removed. */
function messageText(m: ChatMessage): string {
	const parts: string[] = [];
	for (const block of m.content) {
		if (block.type === "text" || block.type === "text_with_context") {
			parts.push(block.text);
		}
	}
	return stripContextBlocks(parts.join("\n")).trim();
}

function line(m: ChatMessage, text: string): string {
	return `${m.role === "user" ? "User" : "Agent"}: ${text}`;
}

/**
 * Build the conversation excerpt for the title request: the first user
 * message plus the latest turns (no duplicates), thoughts / tool calls /
 * pending messages dropped, total length capped. Each line gets an equal
 * share of the budget so one huge message can't crowd out the rest.
 *
 * Returns null when there is nothing to title.
 */
export function buildTitleExcerpt(
	messages: ChatMessage[],
	options: ExcerptOptions = {},
): string | null {
	const maxChars = options.maxChars ?? DEFAULT_EXCERPT_CHARS;
	const tailTurns = options.tailTurns ?? DEFAULT_TAIL_TURNS;

	const usable = messages
		.filter((m) => !m.pending)
		.map((m) => ({ m, text: messageText(m) }))
		.filter((x) => x.text.length > 0);
	if (usable.length === 0) return null;

	const firstUserIdx = usable.findIndex((x) => x.m.role === "user");
	const tailStart = Math.max(0, usable.length - tailTurns);
	const picked = usable.filter(
		(_, i) => i === firstUserIdx || i >= tailStart,
	);

	const separator = "\n\n";
	const budget =
		Math.floor(
			(maxChars - separator.length * (picked.length - 1)) / picked.length,
		) - 1;
	const lines = picked.map(({ m, text }) => {
		const full = line(m, text);
		return full.length > budget
			? `${full.slice(0, Math.max(0, budget - 1))}…`
			: full;
	});
	return lines.join(separator).slice(0, maxChars);
}

/** The single prompt sent to the side session. */
export function buildSideTitlePrompt(excerpt: string): string {
	return (
		"Give a short title for the conversation below. Reply with only the " +
		"title wrapped exactly as <title>your title here</title> — no other " +
		"text, no tool calls. About 20-30 characters, sentence case, starting " +
		"with a strong verb (e.g. Fix, Add, Explain, Debug, Compare). No " +
		'quotes, no trailing punctuation, no phrases like "Conversation with".' +
		"\n\n<conversation>\n" +
		excerpt +
		"\n</conversation>"
	);
}

function cleanTitle(raw: string): string | null {
	let t = raw.replace(/\s+/g, " ").trim();
	t = t.replace(/^["'“‘`]+|["'”’`]+$/g, "").trim();
	t = t.replace(/[.!?:;,]+$/, "").trim();
	if (t.length > MAX_AI_TITLE_CHARS) {
		t = t.slice(0, MAX_AI_TITLE_CHARS - 1).trimEnd() + "…";
	}
	return t ? t : null;
}

/**
 * Parse the side session's reply into a title. Accepts a leading marker, a
 * marker anywhere (models that preface despite instructions), or falls back
 * to the first non-empty line. Returns null when nothing usable came back.
 */
export function parseSideTitleReply(reply: string): string | null {
	const leading = parseLeadingTitle(reply, Number.MAX_SAFE_INTEGER);
	if (leading.status === "resolved") return cleanTitle(leading.title);

	const anywhere = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(reply);
	if (anywhere) return cleanTitle(anywhere[1]);

	const firstLine = reply
		.split("\n")
		.map((l) => l.trim())
		.find((l) => l.length > 0);
	return firstLine ? cleanTitle(firstLine) : null;
}

/** The slice of `AcpClient` the title request needs (test seam). */
export interface SideTitlePort {
	requestSideTitle(
		promptText: string,
		workingDirectory: string,
	): Promise<{ sessionId: string; text: string }>;
}

export type AiTitleResult =
	| { kind: "title"; title: string; sideSessionId: string }
	| { kind: "no-title"; sideSessionId: string }
	| { kind: "no-content" }
	/** The agent can't close the side session, so it would leak (I210). */
	| { kind: "unsupported" }
	/** Waking the tab didn't connect: launch failed or the load was rejected (I387). */
	| { kind: "start-failed" }
	/** A session is bound but its agent process exited (I387). */
	| { kind: "agent-stopped" }
	/** A reset (new chat, agent switch, restart) replaced the wake (I387). */
	| { kind: "superseded" }
	/** The tab runs on another tab's process ([[Agent-Spawned Sessions]] §2). */
	| { kind: "helper-tab" }
	/** A read-only sub-agent tab ([[Claude Code sub-agent tabs]] §4). */
	| { kind: "subagent-tab" }
	| { kind: "failed"; error: unknown };

/**
 * Build the excerpt from the local transcript, ask the agent in a side
 * session, and parse the reply. Never throws.
 */
export async function requestAiTitle(args: {
	messages: ChatMessage[];
	port: SideTitlePort;
	cwd: string;
}): Promise<AiTitleResult> {
	const excerpt = buildTitleExcerpt(args.messages);
	if (!excerpt) return { kind: "no-content" };
	try {
		const reply = await args.port.requestSideTitle(
			buildSideTitlePrompt(excerpt),
			args.cwd,
		);
		const title = parseSideTitleReply(reply.text);
		return title
			? { kind: "title", title, sideSessionId: reply.sessionId }
			: { kind: "no-title", sideSessionId: reply.sessionId };
	} catch (error) {
		if (error instanceof AttachedSessionError) return { kind: "helper-tab" };
		return { kind: "failed", error };
	}
}

/**
 * What a Rename with AI click needs (I387). Every read is a synchronous
 * function so the handler sees current values after an `await`, even though
 * it is registered from an effect with a stale closure.
 */
export interface AiRenameDeps {
	messages: () => ChatMessage[];
	/** `resolveClosesSessions` for this tab, read now. */
	closesSessions: () => boolean | null;
	/** Process initialized and no acquisition in flight or pending. */
	connected: () => boolean;
	/** Start the agent through the lazy owner. */
	wake: () => Promise<WakeOutcome>;
	port: SideTitlePort;
	cwd: () => string;
}

/** The slice of `AcpClient` Rename with AI reads (test seam). */
export interface AiRenameClientPort extends SideTitlePort {
	isInitialized(): boolean;
	getInitializeResult(): {
		capabilities: Pick<AgentCapabilities, "closesSessions">;
	} | null;
}

/**
 * Build the Rename with AI dependencies the way ChatPanel registers them
 * (I387): once, from an effect, so every value is read through a function or
 * a ref at call time. Shared by ChatPanel and its test so the shipped wiring
 * is the tested wiring.
 */
export function buildAiRenameDeps(args: {
	client: AiRenameClientPort;
	messagesRef: { current: ChatMessage[] };
	wakeNowRef: {
		current: ((processUp: () => boolean) => Promise<WakeOutcome>) | null;
	};
	isAcquisitionPendingRef: { current: () => boolean };
	agentIdRef: { current: string };
	/** `settings.agentCapabilityCache`, read at call time. */
	getLaunchCache: () => ClosesSessionsInput["launchCache"];
	/** `resolveAgentLaunchKey(snapshot, agentId)`. */
	resolveLaunchKey: (agentId: string) => string | null;
	cwd: () => string;
}): AiRenameDeps {
	const { client } = args;
	const closesSessions = () =>
		resolveClosesSessions({
			initCaps: client.isInitialized()
				? (client.getInitializeResult()?.capabilities ?? null)
				: null,
			launchCache: args.getLaunchCache(),
			nextLaunchKey: args.agentIdRef.current
				? args.resolveLaunchKey(args.agentIdRef.current)
				: null,
		});
	return {
		messages: () => args.messagesRef.current,
		closesSessions,
		connected: () =>
			client.isInitialized() && !args.isAcquisitionPendingRef.current(),
		wake: () =>
			args.wakeNowRef.current
				? args.wakeNowRef.current(() => client.isInitialized())
				: Promise.resolve("failed"),
		port: client,
		cwd: args.cwd,
	};
}

/**
 * Run one Rename with AI request (I387): ask now, or wake the tab through the
 * lazy owner first and then ask. The decision is read again after the wake
 * with fresh synchronous reads, so a first-ever Kiro V2 launch (capabilities
 * learned at that initialize) is refused before any side session opens.
 * Never throws; never loops.
 */
export async function runAiRename(deps: AiRenameDeps): Promise<AiTitleResult> {
	const decide = () =>
		decideAiRenameStart({
			hasContent: buildTitleExcerpt(deps.messages()) !== null,
			closesSessions: deps.closesSessions(),
			connected: deps.connected(),
		}).kind;
	const ask = () =>
		requestAiTitle({
			messages: deps.messages(),
			port: deps.port,
			cwd: deps.cwd(),
		});

	const first = decide();
	if (first === "no-content") return { kind: "no-content" };
	if (first === "unsupported") return { kind: "unsupported" };
	if (first === "request") return ask();

	const woke = await deps.wake();
	// A first-run card blocked the start (design C § 6). Silent, like a
	// superseded wake: the card already says what to do.
	if (woke === "superseded" || woke === "blocked") return { kind: "superseded" };
	if (woke === "agent-stopped") return { kind: "agent-stopped" };
	if (woke === "failed") return { kind: "start-failed" };

	const after = decide();
	if (after === "request") return ask();
	if (after === "unsupported") return { kind: "unsupported" };
	if (after === "no-content") return { kind: "no-content" };
	// Woke but still not connected: report it, don't wake again.
	return { kind: "start-failed" };
}
