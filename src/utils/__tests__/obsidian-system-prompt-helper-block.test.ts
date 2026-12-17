/**
 * Helper sessions block ([[Obsidian System Prompt – helper sessions block]] T1).
 * Sent only when the toggle is on AND the session was created with
 * "Start helper sessions" stated on its session/new (ctx.helperSessions).
 */
import { describe, it, expect } from "vitest";
import {
	composeObsidianSystemPrompt,
	HELPER_SESSIONS_BLOCK,
	INTERACTIVE_BUTTONS_BLOCK,
	respondInLanguageBlock,
	DEFAULT_OBSIDIAN_SYSTEM_PROMPT_BLOCKS,
	normalizeObsidianSystemPromptSettings,
	obsidianSystemPromptIsCustomized,
	DEFAULT_OBSIDIAN_SYSTEM_PROMPT_SETTINGS,
} from "../obsidian-system-prompt";

const VAULT = "/Users/me/vault";
const blocks = (over = {}) => ({ ...DEFAULT_OBSIDIAN_SYSTEM_PROMPT_BLOCKS, ...over });

// The approved text, verbatim (spec § 1, fixed by Kiro Session Messaging T21; send-result sentence by T22 and T25).
const APPROVED =
	"Helper sessions are on for this chat. When Kiro's `create_session` tool is available, you can hand work to helper sessions that run at the same time as this chat. " +
	"Start helpers when a task splits into independent parts that each need real depth (researching several sources, reviewing separate areas of a codebase, drafting alternatives). " +
	"Each helper costs about as much as a separate chat, so use them when the parallel depth is worth it. " +
	"Stay in this chat for small, quick or step-by-step work, and for anything that depends on the conversation so far. " +
	"A helper starts as a new session from the prompt you give it, so make that prompt self-contained: the goal, the context it needs, the files it may change, and what to send back. " +
	"End each helper's prompt by asking it to send its result with `send_message` to the `sessionId` on its task notification, not to 'parent', which works only for workflow steps, because a helper that only writes a final reply sends you nothing. " +
	"Start each helper's prompt with a short plain first line naming its part of the work, such as Review Docs/Sessions, because that line becomes the helper's name. " +
	"If a helper request is declined, it may be the helper limit or the user's choice: don't retry it, do that part here or ask the user. " +
	"Helpers share this folder with you, so give each one its own files, or tasks that only read, and don't edit those files yourself while they work. " +
	"A result that arrives after your turn ends starts a new turn; one that arrives while you're working comes into that turn, so include it in your reply. " +
	"Before you end the turn, tell the user what you started. While others are still running, say briefly what came in and end the turn. " +
	"When the last one arrives, check and combine them, then report. " +
	"If the user stops a helper, no result comes; a later prompt may list it as ending a turn without messaging you. " +
	"Before you message a helper whose result seems overdue, ask the user whether to restart it: a message restarts a helper that was stopped or whose work ended when Obsidian closed, or makes it report done without finishing. " +
	"If a helper says its work was interrupted, don't tell it to rerun; ask the user first. " +
	"A working helper may answer only when it finishes, so don't wait for the answer.";

describe("helper sessions block (T1)", () => {
	it("carries the approved text verbatim", () => {
		expect(HELPER_SESSIONS_BLOCK).toBe(APPROVED);
	});

	// T8 ([[Helper sessions block – send result sentence]], Kiro Session Messaging T22):
	// a create_session helper can't reach its creator as 'parent', so the block must
	// name the notification's sessionId and mention 'parent' only to rule it out.
	it("tells helpers to send to the task notification's sessionId, never to 'parent'", () => {
		expect(HELPER_SESSIONS_BLOCK).toContain(
			"to send its result with `send_message` to the `sessionId` on its task notification",
		);
		const mentions = [...HELPER_SESSIONS_BLOCK.matchAll(/['"`]parent['"`]/g)];
		expect(mentions.length).toBeGreaterThan(0);
		for (const m of mentions) {
			expect(HELPER_SESSIONS_BLOCK.slice(Math.max(0, m.index - 7), m.index)).toBe("not to ");
		}
	});

	it("is added when the toggle is on and the session stated Start helper sessions", () => {
		const out = composeObsidianSystemPrompt(
			{ blocks: blocks() },
			{ cwd: VAULT, vaultRoot: VAULT, helperSessions: true },
		);
		expect(out).toContain(HELPER_SESSIONS_BLOCK);
	});

	it("is omitted when the session didn't state it (or the fact is absent)", () => {
		for (const helperSessions of [false, undefined]) {
			const out = composeObsidianSystemPrompt(
				{ blocks: blocks() },
				{ cwd: VAULT, vaultRoot: VAULT, helperSessions },
			);
			expect(out).not.toContain("Helper sessions are on");
		}
	});

	it("is omitted when its toggle is off, even with the session fact", () => {
		const out = composeObsidianSystemPrompt(
			{ blocks: blocks({ helperSessions: false }) },
			{ cwd: VAULT, vaultRoot: VAULT, helperSessions: true },
		);
		expect(out).not.toContain("Helper sessions are on");
	});

	it("sits after the interactive-buttons block and before the reply-language block", () => {
		const out = composeObsidianSystemPrompt(
			{ blocks: blocks() },
			{ cwd: VAULT, vaultRoot: VAULT, helperSessions: true, replyLanguageName: "German" },
		) as string;
		const a = out.indexOf(INTERACTIVE_BUTTONS_BLOCK);
		const h = out.indexOf(HELPER_SESSIONS_BLOCK);
		const l = out.indexOf(respondInLanguageBlock("German"));
		expect(a).toBeGreaterThanOrEqual(0);
		expect(h).toBeGreaterThan(a);
		expect(l).toBeGreaterThan(h);
	});

	it("is never added in full mode: the text is sent as written", () => {
		const out = composeObsidianSystemPrompt(
			{ blocks: blocks(), mode: "full", customText: "My prompt" },
			{ cwd: VAULT, vaultRoot: VAULT, helperSessions: true },
		);
		expect(out).toBe("My prompt");
	});

	it("defaults the toggle on, and the normalizer keeps a saved false", () => {
		expect(DEFAULT_OBSIDIAN_SYSTEM_PROMPT_BLOCKS.helperSessions).toBe(true);
		expect(normalizeObsidianSystemPromptSettings({}).blocks.helperSessions).toBe(true);
		expect(
			normalizeObsidianSystemPromptSettings({ blocks: { helperSessions: false } }).blocks
				.helperSessions,
		).toBe(false);
	});

	it("counts as customized when the toggle is off", () => {
		expect(obsidianSystemPromptIsCustomized(DEFAULT_OBSIDIAN_SYSTEM_PROMPT_SETTINGS)).toBe(false);
		expect(
			obsidianSystemPromptIsCustomized({
				...DEFAULT_OBSIDIAN_SYSTEM_PROMPT_SETTINGS,
				blocks: blocks({ helperSessions: false }),
			}),
		).toBe(true);
	});
});
