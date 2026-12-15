/**
 * Helper-sessions block on the live send path (contextNotes set)
 * ([[Obsidian System Prompt – helper sessions block]] T5). Enters at the
 * public preparePrompt seam with the input shape useAgentMessages passes and
 * asserts the assembled agentContent (R2, R3).
 */
import { describe, it, expect } from "vitest";
import { preparePrompt, type PreparePromptInput } from "../message-sender";
import { HELPER_SESSIONS_BLOCK } from "../../utils/obsidian-system-prompt";
import type { IVaultAccess } from "../vault-service";
import type { IMentionService } from "../../utils/mention-parser";

const vaultAccess = { readNote: async () => "" } as unknown as IVaultAccess;
const mentionService = { getAllFiles: () => [] } as unknown as IMentionService;

const base: PreparePromptInput = {
	message: "hello agent",
	vaultBasePath: "/vault",
	contextNotes: [],
};

async function wire(input: Partial<PreparePromptInput>): Promise<string> {
	const r = await preparePrompt({ ...base, ...input }, vaultAccess, mentionService);
	return r.agentContent
		.map((b) => (b.type === "text" ? b.text : ""))
		.join("\n");
}

describe("helper-sessions block on the live send path (T5)", () => {
	it("is in the wrapped system instruction when the session stated helpers", async () => {
		const text = await wire({ sendsSystemInstruction: true, helperSessionsOn: true });
		const start = text.indexOf("<obsidian_system_instruction>");
		const end = text.indexOf("</obsidian_system_instruction>");
		const at = text.indexOf(HELPER_SESSIONS_BLOCK);
		expect(start).toBeGreaterThanOrEqual(0);
		expect(at).toBeGreaterThan(start);
		expect(at).toBeLessThan(end);
	});

	it("is absent when the session didn't state helpers", async () => {
		const text = await wire({ sendsSystemInstruction: true, helperSessionsOn: false });
		expect(text).toContain("<obsidian_system_instruction>");
		expect(text).not.toContain("Helper sessions are on");
	});

	it("is absent on a continuing send, even with the fact", async () => {
		const text = await wire({ sendsSystemInstruction: false, helperSessionsOn: true });
		expect(text).not.toContain("Helper sessions are on");
	});
});
