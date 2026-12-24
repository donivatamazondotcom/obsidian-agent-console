import type * as acp from "@agentclientprotocol/sdk";
import { bench, describe } from "vitest";

import { AcpHandler } from "../acp-handler";
import { PermissionManager } from "../permission-handler";

/**
 * [[Helper adapter architecture]] § Hot-path cost, pass bar: `sessionUpdate`
 * stays within +25 ns per update of `origin/main` for a non-Kiro own-session
 * update, a Kiro V3 own-session update, and Kiro V3 with one routed helper.
 * Every agent's streaming runs through this entry, once per chunk.
 *
 * One iteration sends 1,000 chunk updates through a handler with a no-op
 * listener, so per-update cost = mean / 1000.
 *
 * Run: `npm run bench`, here and on `origin/main`, and compare means. The
 * perf gate reports these as NEW until its baseline is ratcheted, and then
 * checks a % change against that baseline, not the +25 ns bar.
 */

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];
const logger = { log: () => {}, debug: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
const terminals = () =>
	({ createTerminal: () => "t", killAllTerminals: () => {}, hasLiveTerminals: () => false }) as unknown as Terminals;

function handler(current: string, v3: boolean): AcpHandler {
	// eslint-disable-next-line prefer-const -- perm's callback reads h, so h is declared before the handler that needs perm exists
	let h: AcpHandler;
	const perm = new PermissionManager({ onSessionUpdate: (u) => h.emitSessionUpdate(u) }, () => false);
	h = new AcpHandler(perm, terminals(), () => "/w", () => current, logger, () => "posix", () => v3, () => v3, () => terminals());
	h.onSessionUpdate(() => {});
	return h;
}

const chunk = (sessionId: string, text: string) =>
	({ sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } }) as unknown as acp.SessionNotification;

const N = 1000;
const own = Array.from({ length: N }, (_, i) => chunk("P", `x${i}`));
const mixed = Array.from({ length: N }, (_, i) => chunk(i % 2 === 0 ? "P" : "H", `x${i}`));

const nonKiro = handler("P", false);
const kiroOwn = handler("P", true);
const kiroHelper = handler("P", true);
void kiroHelper.sessionUpdate({
	sessionId: "P",
	update: {
		sessionUpdate: "tool_call_update",
		toolCallId: "spawn-1",
		status: "completed",
		rawOutput: { sessionId: "H", relationshipRecorded: true },
	},
} as unknown as acp.SessionNotification);
kiroHelper.addRoute("H", handler("H", true));

describe("AcpHandler.sessionUpdate (1,000 chunk updates)", () => {
	bench("non-Kiro, own session", () => {
		for (const u of own) void nonKiro.sessionUpdate(u);
	});
	bench("Kiro V3, own session", () => {
		for (const u of own) void kiroOwn.sessionUpdate(u);
	});
	bench("Kiro V3, own session and one routed helper (half each)", () => {
		for (const u of mixed) void kiroHelper.sessionUpdate(u);
	});
});
