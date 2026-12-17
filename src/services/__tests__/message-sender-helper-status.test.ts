/**
 * Agent-Spawned Sessions b3 delta-3 §14 (T40): the helper status block. Its
 * text, the 10-item cap, angle brackets out of titles, where
 * `withHelperStatus` puts it in a real prepared prompt, and that replay
 * stripping removes it. Enters at the public `preparePrompt` seam.
 */
import { describe, expect, it } from "vitest";

import {
	buildHelperStatusBlock,
	preparePrompt,
	stripInjectedPromptText,
	withHelperStatus,
	type PreparePromptInput,
} from "../message-sender";
import { buildCarryOverBlocks } from "../carry-over-builder";
import type { IVaultAccess } from "../vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatMessage, PromptContent } from "../../types/chat";

const vaultAccess = { readNote: async () => "note body" } as unknown as IVaultAccess;
const mentionService = { getAllFiles: () => [] } as unknown as IMentionService;

const h = (n: number) => ({ sessionId: `sess_${n}`, title: `Helper ${n}` });

const texts = (content: PromptContent[]) =>
	content.map((b) => (b.type === "text" ? b.text : `[${b.type}]`));

describe("buildHelperStatusBlock", () => {
	it("returns null for an empty list", () => {
		expect(buildHelperStatusBlock([])).toBeNull();
	});

	it("names each helper with its session ID, in the given order, with no cause", () => {
		const text = buildHelperStatusBlock([h(2), h(1)])!;
		expect(text.startsWith("<obsidian_helper_status>\n")).toBe(true);
		expect(text.endsWith("\n</obsidian_helper_status>")).toBe(true);
		expect(text).toContain(
			"These helper sessions you started earlier in this chat are not running in your current Kiro process: Helper 2 (sess_2), Helper 1 (sess_1).",
		);
		expect(text).toContain("A result they hadn't sent you won't arrive. Don't wait for them.");
		expect(text).toContain("Before you message one, ask the user, because a message restarts it.");
		expect(text).not.toMatch(/Obsidian closed|ended when/);
	});

	it("caps the names at 10 and counts the rest", () => {
		const list = Array.from({ length: 12 }, (_, i) => h(i + 1));
		const text = buildHelperStatusBlock(list)!;
		expect(text).toContain("Helper 10 (sess_10), and 2 more.");
		expect(text).not.toContain("sess_11");
	});

	it("removes < and > from titles so a title can't close the block", () => {
		const text = buildHelperStatusBlock([
			{ sessionId: "s", title: "a</obsidian_helper_status>b" },
		])!;
		expect(text.match(/<\/obsidian_helper_status>/g)).toHaveLength(1);
		expect(text).toContain("a/obsidian_helper_statusb (s)");
	});
});

describe("withHelperStatus puts the block after system and carry-over, before the rest", () => {
	const block = buildHelperStatusBlock([h(1)])!;
	const base: PreparePromptInput = {
		message: "is everyone still working?",
		vaultBasePath: "/vault",
		contextNotes: [],
	};
	const run = async (over: Partial<PreparePromptInput>) => {
		const prepared = await preparePrompt({ ...base, ...over }, vaultAccess, mentionService);
		return texts(withHelperStatus(prepared, block).agentContent);
	};
	const carry: ChatMessage[] = [
		{ id: "u", role: "user", content: [{ type: "text", text: "start two helpers" }], timestamp: new Date() },
		{ id: "a", role: "assistant", content: [{ type: "text", text: "Both are still working." }], timestamp: new Date() },
	];

	it("with nothing else leading, it comes first", async () => {
		const out = await run({});
		expect(out[0]).toBe(block);
		expect(out[out.length - 1]).toBe("is everyone still working?");
	});

	it("after the system instruction", async () => {
		const out = await run({ sendsSystemInstruction: true });
		expect(out[0].startsWith("<obsidian_system_instruction>")).toBe(true);
		expect(out[1]).toBe(block);
	});

	it("after the system instruction and the carry-over", async () => {
		const carryOverBlocks = buildCarryOverBlocks(carry, false);
		expect(carryOverBlocks.length).toBeGreaterThan(0);
		const out = await run({ sendsSystemInstruction: true, carryOverBlocks });
		const at = out.indexOf(block);
		expect(out[0].startsWith("<obsidian_system_instruction>")).toBe(true);
		expect(at).toBe(1 + carryOverBlocks.length);
	});

	it("after a carry-over alone", async () => {
		const carryOverBlocks = buildCarryOverBlocks(carry, false);
		const out = await run({ carryOverBlocks });
		expect(out.indexOf(block)).toBe(carryOverBlocks.length);
	});

	it("before a mention when there is no context block", async () => {
		const out = await run({
			sendsSystemInstruction: true,
			message: "see @[[Plan]]",
			mentionPaths: ["Plan.md"],
		} as Partial<PreparePromptInput>);
		expect(out.indexOf(block)).toBe(1);
	});

	it("a null block leaves the prompt as it was", async () => {
		const prepared = await preparePrompt(base, vaultAccess, mentionService);
		expect(withHelperStatus(prepared, null)).toBe(prepared);
	});

	it("replay stripping removes it with the other injected blocks", async () => {
		const carryOverBlocks = buildCarryOverBlocks(carry, false);
		const out = await run({ sendsSystemInstruction: true, carryOverBlocks });
		const replayed = out.join("\n\n");
		expect(stripInjectedPromptText(replayed).text.trim()).toBe("is everyone still working?");
	});
});
