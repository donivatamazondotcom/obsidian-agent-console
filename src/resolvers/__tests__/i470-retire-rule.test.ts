/**
 * I470 changes 3 and 4: a reset retires the old session whenever the tab's
 * client holds one, the agent switch included, and re-reads that at the
 * retire step.
 *
 * Seams (R2): the pure `decideSessionIntent` (truth table), the
 * `retireLiveSession` executor with a recording port, and
 * `clientHoldsSessionToRetire` against a REAL AcpClient whose connection
 * (the declared `acp/` port, R4) is faked. Outcomes (R3): the decision, the
 * port calls the executor makes, the predicate's value. Literal expected
 * values (R5).
 *
 * Spec: [[I470 fix plan]] § Proposed solution 3–4.
 */
import { describe, expect, it, vi } from "vitest";
import * as acp from "@agentclientprotocol/sdk";
import {
	decideSessionIntent,
	type DecideSessionIntentParams,
	type SessionIntentDecision,
} from "../agent-switch";
import {
	clientHoldsSessionToRetire,
	retireLiveSession,
} from "../../services/retire-live-session";
import { AcpClient } from "../../acp/acp-client";
import type AgentClientPlugin from "../../plugin";

const CUR = "kiro";
const OTHER = "claude-code";

type Extra = { clientHoldsSession?: boolean; reconnectInFlight?: boolean };

function decide(
	p: Omit<DecideSessionIntentParams, "currentAgentId"> & Extra,
): SessionIntentDecision {
	return decideSessionIntent({ currentAgentId: CUR, ...p } as DecideSessionIntentParams);
}

describe("I470 decideSessionIntent: an agent switch retires like New chat", () => {
	// [[Pending approvals when a chat clears]] §2: respawn either way, so the
	// switch never waits on the agent being left.
	it.each([
		[true, "respawn"],
		[false, "respawn"],
	] as const)("switch with a bound session, closesSessions=%s → %s", (closesSessions, retire) => {
		expect(
			decide({
				intent: "switch-agent",
				requestedAgentId: OTHER,
				hasSession: true,
				messageCount: 3,
				closesSessions,
			}),
		).toEqual({ kind: "recreate-lazy", agentId: OTHER, retire });
	});

	it("New chat with another agent and a bound session → respawn when the agent can't close", () => {
		expect(
			decide({
				intent: "new-chat",
				requestedAgentId: OTHER,
				hasSession: true,
				messageCount: 3,
				closesSessions: false,
			}),
		).toEqual({ kind: "recreate-eager", agentId: OTHER, retire: "respawn" });
	});

	it("switch with no bound session but a load in flight → recreate-lazy with respawn", () => {
		expect(
			decide({
				intent: "switch-agent",
				requestedAgentId: OTHER,
				hasSession: false,
				messageCount: 3,
				closesSessions: true,
				clientHoldsSession: true,
			}),
		).toEqual({ kind: "recreate-lazy", agentId: OTHER, retire: "respawn" });
	});

	it("switch on an idle empty tab whose client holds a session → recreate-lazy with respawn (not swap-idle)", () => {
		expect(
			decide({
				intent: "switch-agent",
				requestedAgentId: OTHER,
				hasSession: false,
				messageCount: 0,
				closesSessions: true,
				clientHoldsSession: true,
			}),
		).toEqual({ kind: "recreate-lazy", agentId: OTHER, retire: "respawn" });
	});

	it("switch on an idle empty tab whose reconnect is still starting → recreate-lazy with none", () => {
		expect(
			decide({
				intent: "switch-agent",
				requestedAgentId: OTHER,
				hasSession: false,
				messageCount: 0,
				closesSessions: true,
				reconnectInFlight: true,
			}),
		).toEqual({ kind: "recreate-lazy", agentId: OTHER, retire: "none" });
	});

	it("switch with neither → swap-idle when empty, recreate-lazy with none otherwise (unchanged)", () => {
		const base = { intent: "switch-agent" as const, requestedAgentId: OTHER, hasSession: false, closesSessions: true };
		expect(decide({ ...base, messageCount: 0 })).toEqual({ kind: "swap-idle", agentId: OTHER });
		expect(decide({ ...base, messageCount: 3 })).toEqual({ kind: "recreate-lazy", agentId: OTHER, retire: "none" });
	});
});

describe("I470 decideSessionIntent: a reset with no bound session but a held one", () => {
	it.each(["new-chat", "new-chat-in-directory"] as const)(
		"%s with a load in flight or failed → respawn",
		(intent) => {
			expect(
				decide({ intent, hasSession: false, messageCount: 3, closesSessions: true, clientHoldsSession: true }),
			).toEqual({ kind: "recreate-eager", agentId: CUR, retire: "respawn" });
		},
	);

	it("New chat on an empty tab whose client holds a session → recreate-eager with respawn (not noop)", () => {
		expect(
			decide({ intent: "new-chat", hasSession: false, messageCount: 0, closesSessions: true, clientHoldsSession: true }),
		).toEqual({ kind: "recreate-eager", agentId: CUR, retire: "respawn" });
	});

	it("same-agent pick on an empty tab whose client holds a session → recreate-lazy with respawn (not noop)", () => {
		expect(
			decide({
				intent: "switch-agent",
				requestedAgentId: CUR,
				hasSession: false,
				messageCount: 0,
				closesSessions: true,
				clientHoldsSession: true,
			}),
		).toEqual({ kind: "recreate-lazy", agentId: CUR, retire: "respawn" });
	});

	it("New chat / same-agent pick on an empty tab whose reconnect is still starting → reset with none", () => {
		expect(
			decide({ intent: "new-chat", hasSession: false, messageCount: 0, closesSessions: true, reconnectInFlight: true }),
		).toEqual({ kind: "recreate-eager", agentId: CUR, retire: "none" });
		expect(
			decide({
				intent: "switch-agent",
				requestedAgentId: CUR,
				hasSession: false,
				messageCount: 0,
				closesSessions: true,
				reconnectInFlight: true,
			}),
		).toEqual({ kind: "recreate-lazy", agentId: CUR, retire: "none" });
	});

	it("both false on an empty tab → noop (unchanged)", () => {
		expect(decide({ intent: "new-chat", hasSession: false, messageCount: 0, closesSessions: true })).toEqual({ kind: "noop" });
		expect(
			decide({ intent: "switch-agent", requestedAgentId: CUR, hasSession: false, messageCount: 0, closesSessions: true }),
		).toEqual({ kind: "noop" });
	});

	it("attached → none and linked helpers → respawn, whatever the client holds (unchanged)", () => {
		expect(
			decide({ intent: "new-chat", hasSession: false, messageCount: 3, closesSessions: true, attached: true, clientHoldsSession: true }),
		).toEqual({ kind: "recreate-eager", agentId: CUR, retire: "none" });
		expect(
			decide({ intent: "switch-agent", requestedAgentId: OTHER, hasSession: true, messageCount: 3, closesSessions: true, hasLinkedHelpers: true }),
		).toEqual({ kind: "recreate-lazy", agentId: OTHER, retire: "respawn" });
	});
});

function recordingPort(holds: boolean, working = 0) {
	const calls: string[] = [];
	const port = {
		closeLiveSession: vi.fn(async () => {
			calls.push("close");
		}),
		respawn: vi.fn(async () => {
			calls.push("respawn");
		}),
		warn: vi.fn(),
		discardUnsent: vi.fn(async () => {
			calls.push("discard");
		}),
		countWorkingHelpers: vi.fn(() => {
			calls.push("count");
			return working;
		}),
		onHelpersStopped: vi.fn((n: number) => {
			calls.push(`stopped ${n}`);
		}),
		holdsSession: vi.fn(() => holds),
	};
	return { port, calls };
}

describe("I470 retireLiveSession re-reads the client at the retire step", () => {
	it("none with a session held now → respawns, counting helpers first", async () => {
		const { port, calls } = recordingPort(true, 2);
		await expect(retireLiveSession("none", port)).resolves.toBe("respawned");
		expect(calls).toEqual(["discard", "count", "respawn", "stopped 2"]);
	});

	it("none with nothing held → none, no respawn", async () => {
		const { port, calls } = recordingPort(false);
		await expect(retireLiveSession("none", port)).resolves.toBe("none");
		expect(calls).toEqual(["discard"]);
	});

	it("close and respawn are unaffected by the port", async () => {
		const close = recordingPort(true);
		await expect(retireLiveSession("close", close.port)).resolves.toBe("closed");
		expect(close.calls).toEqual(["discard", "close"]);
		const respawn = recordingPort(false);
		await expect(retireLiveSession("respawn", respawn.port)).resolves.toBe("respawned");
		expect(respawn.calls).toEqual(["discard", "count", "respawn"]);
	});
});

describe("I470 clientHoldsSessionToRetire on a real AcpClient", () => {
	function makeClient() {
		const plugin = {
			settings: { windowsWslMode: false },
			manifest: { version: "0.0.0-test" },
			isAutoAllowOn: () => false,
		} as unknown as AgentClientPlugin;
		const client = new AcpClient(plugin);
		let open: (() => void) | null = null;
		const request = vi.fn(async (method: string) => {
			if (method === acp.methods.agent.session.load) {
				await new Promise<void>((r) => (open = r));
			}
			return {};
		});
		(client as unknown as { connection: unknown }).connection = {
			agent: { request, notify: vi.fn(async () => undefined) },
		};
		return { client, open: () => open?.() };
	}

	it("true while a load is in flight and after it resolves; false after disconnect", async () => {
		const { client, open } = makeClient();
		expect(clientHoldsSessionToRetire(client)).toBe(false);
		const pending = client.loadSession("sess_B", "/tmp");
		await new Promise((r) => setTimeout(r, 0));
		expect(clientHoldsSessionToRetire(client)).toBe(true);
		open();
		await pending;
		expect(clientHoldsSessionToRetire(client)).toBe(true);
		await client.disconnect();
		expect(clientHoldsSessionToRetire(client)).toBe(false);
	});

	it("false while attached, whatever it names", () => {
		expect(
			clientHoldsSessionToRetire({ isAttached: () => true, getSessionId: () => "sess_H" }),
		).toBe(false);
	});
});
