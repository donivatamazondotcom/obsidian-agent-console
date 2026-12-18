/**
 * I459 C4 (T16): tool-result images and audio are capped in saved
 * transcripts. A transcript keeps an item's base64 `data` up to 2 MB per
 * item and 10 MB per transcript, newest first; an item over either cap is
 * saved without `data`, with the size left out, so a restore shows the
 * "Image not saved (n MB)" placeholder. The live messages are not changed.
 *
 * Enters at SessionStorage.saveSessionMessages → loadSessionMessages over
 * an in-memory adapter (the vault adapter is the declared port). Outcome
 * asserted: what the written file holds and what a restore returns.
 */
import { describe, expect, it, vi } from "vitest";

import { SessionStorage } from "../session-storage";
import type { ChatMessage, ToolCallContent } from "../../types/chat";

const MB = 1024 * 1024;

function makeStorage() {
	const files = new Map<string, string>();
	const dirs = new Set<string>();
	const adapter = {
		exists: vi.fn(async (p: string) => files.has(p) || dirs.has(p)),
		mkdir: vi.fn(async (p: string) => {
			dirs.add(p);
		}),
		write: vi.fn(async (p: string, data: string) => {
			files.set(p, data);
		}),
		read: vi.fn(async (p: string) => {
			const v = files.get(p);
			if (v === undefined) throw new Error(`not found: ${p}`);
			return v;
		}),
		remove: vi.fn(async (p: string) => {
			files.delete(p);
		}),
	};
	const plugin = {
		app: { vault: { adapter, configDir: "test-config" } },
		manifest: { id: "agent-console" },
	};
	const settingsAccess = { getSnapshot: vi.fn(), updateSettings: vi.fn() };
	const storage = new SessionStorage(
		plugin as unknown as ConstructorParameters<typeof SessionStorage>[0],
		settingsAccess,
	);
	return { storage, files };
}

const media = (type: "image" | "audio", bytes: number, mark = "A"): ToolCallContent => ({
	type: "content",
	content: {
		type,
		mimeType: type === "image" ? "image/png" : "audio/wav",
		data: mark.repeat(bytes),
	},
});

function toolMessage(id: string, at: number, items: ToolCallContent[]): ChatMessage {
	return {
		id,
		role: "assistant",
		content: [
			{ type: "tool_call", toolCallId: `tc-${id}`, status: "completed", content: items },
		],
		timestamp: new Date(at),
	};
}

function blocksOf(messages: ChatMessage[]) {
	return messages.flatMap((m) =>
		m.content.flatMap((c) =>
			c.type === "tool_call"
				? (c.content ?? []).flatMap((i) => (i.type === "content" ? [i.content] : []))
				: [],
		),
	);
}

async function roundTrip(messages: ChatMessage[]) {
	const { storage, files } = makeStorage();
	expect(await storage.saveSessionMessages("rec-1", "claude-code-acp", messages)).toBe(true);
	const written = [...files.values()][0];
	const restored = await storage.loadSessionMessages("rec-1");
	return { written, restored: restored! };
}

describe("I459 C4: media caps in saved transcripts", () => {
	it("an item over 2 MB is saved without data; one at exactly 2 MB is kept", async () => {
		const live = [
			toolMessage("a", 1, [media("image", 2 * MB + 1, "B")]),
			toolMessage("b", 2, [media("audio", 2 * MB, "C")]),
		];
		const { written, restored } = await roundTrip(live);
		const [big, edge] = blocksOf(restored);
		expect(big).toEqual({ type: "image", mimeType: "image/png", omittedBytes: Math.floor(((2 * MB + 1) * 3) / 4) });
		expect(edge.type === "audio" && edge.data?.length).toBe(2 * MB);
		expect(written.includes("BBBB")).toBe(false);
		// The live transcript keeps its data.
		const liveBig = blocksOf(live)[0];
		expect(liveBig.type === "image" && liveBig.data?.length).toBe(2 * MB + 1);
	});

	it("a transcript keeps 10 MB of media, newest first", async () => {
		// Six 1.9 MB images, oldest first: the newest five fit (9.5 MB).
		const size = Math.floor(1.9 * MB);
		const live = [
			toolMessage("m1", 1, [media("image", size, "1")]),
			toolMessage("m2", 2, [media("image", size, "2"), media("image", size, "3")]),
			toolMessage("m3", 3, [media("image", size, "4"), media("image", size, "5"), media("image", size, "6")]),
		];
		const { restored } = await roundTrip(live);
		const blocks = blocksOf(restored);
		expect(blocks.map((b) => (b.type === "image" ? b.data !== undefined : null))).toEqual([
			false,
			true,
			true,
			true,
			true,
			true,
		]);
		expect(blocks[0]).toEqual({ type: "image", mimeType: "image/png", omittedBytes: Math.floor((size * 3) / 4) });
	});

	it("text results and other blocks are saved unchanged", async () => {
		const items: ToolCallContent[] = [
			{ type: "content", content: { type: "text", text: "x".repeat(3 * MB) } },
			{ type: "diff", path: "/v/a.md", newText: "n", oldText: "o" },
		];
		const { restored } = await roundTrip([toolMessage("t", 1, items)]);
		const call = restored[0].content[0];
		expect(call.type === "tool_call" && call.content).toEqual(items);
	});
});
