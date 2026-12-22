/**
 * I429 Amendment 1: the `acp/` edge reads Kiro V3's per-output marker
 * (`_meta.kiro.replayId`, probed on 3.12.1-nightly.2) into the domain
 * chunk's `outputId`. Nothing outside `acp/` sees `_meta`.
 */
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpHandler } from "../acp-handler";
import { readKiroOutputId } from "../kiro-session-parsers";
import type { SessionUpdate } from "../../types/session";

type Perm = ConstructorParameters<typeof AcpHandler>[0];

function makeHandler(v3: boolean) {
	const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as ConstructorParameters<typeof AcpHandler>[4];
	const perm = { request: vi.fn(), cancelForSession: vi.fn() } as unknown as Perm;
	const handler = new AcpHandler(perm, {} as ConstructorParameters<typeof AcpHandler>[1], () => "", () => "P", logger, () => "posix", () => v3, () => v3);
	const received: SessionUpdate[] = [];
	handler.onSessionUpdate((u) => received.push(u));
	return { handler, received };
}

const chunk = (kind: string, text: string, kiro?: Record<string, unknown>) =>
	({
		sessionId: "P",
		update: { sessionUpdate: kind, content: { type: "text", text }, ...(kiro ? { _meta: { kiro } } : {}) },
	}) as unknown as acp.SessionNotification;

describe("readKiroOutputId", () => {
	it.each([
		[{ kiro: { replayId: "a1-say" } }, "a1-say"],
		[{ kiro: { replayId: "" } }, null],
		[{ kiro: { replayId: 7 } }, null],
		[{ kiro: {} }, null],
		[{}, null],
		[null, null],
		[undefined, null],
		["x", null],
	])("%j → %j", (meta, expected) => expect(readKiroOutputId(meta)).toBe(expected));
});

describe("I429: chunk outputId at the edge", () => {
	it("a V3 text chunk with a replayId carries it as outputId", async () => {
		const { handler, received } = makeHandler(true);
		await handler.sessionUpdate(chunk("agent_message_chunk", "hi", { replayId: "a1-say", turnId: "t" }));
		expect(received.filter((u) => u.type === "agent_message_chunk")).toMatchObject([{ text: "hi", outputId: "a1-say" }]);
	});

	it("a V3 thought chunk carries it too", async () => {
		const { handler, received } = makeHandler(true);
		await handler.sessionUpdate(chunk("agent_thought_chunk", "hm", { replayId: "a1-say" }));
		expect(received.filter((u) => u.type === "agent_thought_chunk")).toMatchObject([{ outputId: "a1-say" }]);
	});

	it("a V3 chunk without one has no outputId", async () => {
		const { handler, received } = makeHandler(true);
		await handler.sessionUpdate(chunk("agent_message_chunk", "hi"));
		const c = received.find((u) => u.type === "agent_message_chunk");
		expect(c && "outputId" in c).toBe(false);
	});

	it("a non-V3 connection never reads it", async () => {
		const { handler, received } = makeHandler(false);
		await handler.sessionUpdate(chunk("agent_message_chunk", "hi", { replayId: "a1-say" }));
		const c = received.find((u) => u.type === "agent_message_chunk");
		expect(c).toBeDefined();
		expect(c && "outputId" in c).toBe(false);
	});
});
