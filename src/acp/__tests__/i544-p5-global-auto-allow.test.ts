/**
 * I544 P5 option (a) (D8) at the `acp/` edge.
 * - `readKiroAsk` reads Kiro V3's measured reason from `_meta.kiro.consent`
 *   (probed 12/28, kiro-cli 3.14.1-nightly.12), with no command-text
 *   matching. `askRule` (the agent config's own `ask`) and `protectedPath`
 *   (Kiro's own tools writing its config, D9 (a)) are held.
 * - `autoAllowAnswer(params, on)` is the one auto-answer test for the
 *   permission manager and the handler's spawn reservation: never an
 *   agent-owned ask, never a held ask, only a one-time allow.
 * - Kiro V2 sends no consent, so every V2 ask with a one-time allow is
 *   answered.
 *
 * Spec: [[I544 fix plan]] § P5 items 3–5.
 */
import { describe, expect, it, vi } from "vitest";
import * as acp from "@agentclientprotocol/sdk";

import { AcpHandler } from "../acp-handler";
import { autoAllowAnswer, PermissionManager } from "../permission-handler";
import { readKiroAsk } from "../kiro-session-parsers";
import { openSpawnCount } from "../helper-sessions";
import type { SessionUpdate } from "../../types/session";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];
const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

const once = { optionId: "accept", name: "Allow", kind: "allow_once" } as const;
const always = { optionId: "always", name: "Always allow", kind: "allow_always" } as const;
const reject = { optionId: "reject", name: "Deny", kind: "reject_once" } as const;

function ask(
	meta?: Record<string, unknown>,
	options: acp.PermissionOption[] = [once, always, reject],
	sessionId = "P",
): acp.RequestPermissionRequest {
	return {
		sessionId,
		toolCall: { toolCallId: "t1", title: "touch /tmp/zz-y", status: "pending" },
		options,
		...(meta ? { _meta: meta } : {}),
	} as acp.RequestPermissionRequest;
}
const kiro = (toolId: string, consent: Record<string, unknown>) => ({ kiro: { toolId, consent } });

/** Probed: an agent-profile ask rule (shell, filesystem, MCP; own tab and helper). */
const askRule = (extra: Record<string, unknown> = {}) =>
	kiro("mcp_slack_mcp_post_message", {
		capability: "mcp",
		askType: "explicit",
		source: "agent-profile",
		scope: "agent",
		alwaysAllowUnavailableReason: "ask_rule",
		...extra,
	});
/** Probed: Kiro's own per-spawn rule. */
const spawnConsent = {
	capability: "sessions",
	resource: "create/local",
	askType: "explicit",
	alwaysAllowUnavailableReason: "kiro_rule",
	scope: "kiro",
	source: "kiro-scope",
};
/** Probed: a command Kiro can't save a rule for (`>` / heredoc outside the workspace). */
const notSaveable = (extra: Record<string, unknown> = {}) =>
	kiro("run_command", {
		capability: "shell",
		resource: "cat > ~/.kiro/agents/x.json <<'EOF'",
		askType: "explicit",
		persistableConsent: false,
		alwaysAllowUnavailableReason: "command_not_saveable",
		...extra,
	});
const protectedPath = kiro("fs_write", { capability: "filesystem", askType: "explicit", source: "kiro-scope:protected-path" });
const noRule = kiro("run_command", { capability: "shell", resource: "touch /tmp/zz-y", askType: "implicit" });
const turnApproval = { kiro: { type: "turn_approval", askKind: "turn_approval" } };

describe("readKiroAsk", () => {
	it("ask_rule with and without askType → askRule", () => {
		expect(readKiroAsk(ask(askRule()))).toBe("askRule");
		expect(readKiroAsk(ask(askRule({ askType: undefined })))).toBe("askRule");
	});
	it("create_session from Kiro's own rule → spawn; from a user ask rule (K23 fixed) → askRule", () => {
		expect(readKiroAsk(ask(kiro("create_session", spawnConsent)))).toBe("spawn");
		expect(
			readKiroAsk(ask(kiro("create_session", { capability: "sessions", askType: "explicit", source: "agent-profile", alwaysAllowUnavailableReason: "ask_rule" }))),
		).toBe("askRule");
	});
	it("command_not_saveable, explicit or implicit, no source → notSaveable (no text matching: a .kiro target too)", () => {
		expect(readKiroAsk(ask(notSaveable()))).toBe("notSaveable");
		expect(readKiroAsk(ask(notSaveable({ askType: "implicit" })))).toBe("notSaveable");
	});
	it("kiro-scope:protected-path → protectedPath", () => {
		expect(readKiroAsk(ask(protectedPath))).toBe("protectedPath");
	});
	it("an implicit consent with no reason → noRule", () => {
		expect(readKiroAsk(ask(noRule))).toBe("noRule");
	});
	it("kiro-scope / kiro_rule on a shell tool → kiroOwn; kiro-scope:foo with no reason → kiroOwn", () => {
		expect(readKiroAsk(ask(kiro("run_command", { source: "kiro-scope", alwaysAllowUnavailableReason: "kiro_rule" })))).toBe("kiroOwn");
		expect(readKiroAsk(ask(kiro("run_command", { source: "kiro-scope:foo" })))).toBe("kiroOwn");
	});
	it("an unknown reason from agent-profile → other; explicit with no reason → other", () => {
		expect(readKiroAsk(ask(kiro("run_command", { source: "agent-profile", alwaysAllowUnavailableReason: "something_new" })))).toBe("other");
		expect(readKiroAsk(ask(kiro("run_command", { askType: "explicit" })))).toBe("other");
	});
	it("no consent (Kiro V2, other agents) → undefined", () => {
		expect(readKiroAsk(ask())).toBeUndefined();
		expect(readKiroAsk(ask({ kiro: { toolId: "run_command" } }))).toBeUndefined();
	});
});

describe("autoAllowAnswer", () => {
	it("off → null", () => {
		expect(autoAllowAnswer(ask(noRule), false)).toBeNull();
	});
	it("held asks, Review changes and no one-time allow → null", () => {
		expect(autoAllowAnswer(ask(askRule()), true)).toBeNull();
		expect(autoAllowAnswer(ask(protectedPath), true)).toBeNull();
		expect(autoAllowAnswer(ask(turnApproval), true)).toBeNull();
		expect(autoAllowAnswer(ask(noRule, [always, reject]), true)).toBeNull();
	});
	it("else the allow_once id, never allow_always", () => {
		for (const meta of [noRule, notSaveable(), kiro("create_session", spawnConsent), undefined]) {
			expect(autoAllowAnswer(ask(meta), true)).toBe("accept");
		}
	});
});

async function settled<T>(p: Promise<T>): Promise<T | "pending"> {
	return Promise.race([p, new Promise<"pending">((r) => setTimeout(() => r("pending"), 0))]);
}

function manager(on: boolean) {
	const updates: SessionUpdate[] = [];
	const m = new PermissionManager({ onSessionUpdate: (u) => updates.push(u) }, () => on);
	return { m, updates };
}

describe("PermissionManager with Auto-allow on (D8)", () => {
	it("Kiro V3 noRule, notSaveable and spawn asks: answered once, no row", async () => {
		for (const meta of [noRule, notSaveable(), kiro("create_session", spawnConsent)]) {
			const { m, updates } = manager(true);
			expect(await m.request(ask(meta))).toEqual({ outcome: { outcome: "selected", optionId: "accept" } });
			expect(updates).toEqual([]);
		}
	});
	it("a Kiro V2 request with no _meta.kiro is answered allow_once", async () => {
		const { m } = manager(true);
		expect(await m.request(ask())).toEqual({ outcome: { outcome: "selected", optionId: "accept" } });
	});
	it("askRule, protectedPath and Review changes wait", async () => {
		for (const meta of [askRule(), protectedPath, turnApproval]) {
			const { m } = manager(true);
			expect(await settled(m.request(ask(meta)))).toBe("pending");
			expect(m.hasPendingFor("P")).toBe(true);
		}
	});
	it("off: a noRule ask waits", async () => {
		const { m } = manager(false);
		expect(await settled(m.request(ask(noRule)))).toBe("pending");
	});
	it("every Kiro request row carries kiroAsk; V2 rows carry none", async () => {
		const { m, updates } = manager(false);
		void m.request(ask(askRule()));
		void m.request({ ...ask(), toolCall: { toolCallId: "t2", title: "x" } } as acp.RequestPermissionRequest);
		const rows = updates.filter((u) => u.type === "tool_call") as Array<SessionUpdate & { kiroAsk?: string; toolCallId: string }>;
		expect(rows.find((r) => r.toolCallId === "t1")?.kiroAsk).toBe("askRule");
		expect(rows.find((r) => r.toolCallId === "t2")?.kiroAsk).toBeUndefined();
	});
});

describe("AcpHandler spawn reservation with Auto-allow on (D8)", () => {
	function makeHandler(limit: number | null = null) {
		// eslint-disable-next-line prefer-const
		let handler: AcpHandler;
		const perm = new PermissionManager({ onSessionUpdate: (u) => handler.emitSessionUpdate(u) }, () => true);
		handler = new AcpHandler(
			perm,
			{
				createTerminal: vi.fn(() => "term-1"),
				getOutput: vi.fn(() => ({ output: "", truncated: false })),
				waitForExit: vi.fn(() => Promise.resolve({ exitCode: 0 })),
				killTerminal: vi.fn(() => true),
				releaseTerminal: vi.fn(() => true),
				hasLiveTerminals: vi.fn(() => false),
				killAllTerminals: vi.fn(),
			} as unknown as Terminals,
			() => "/w",
			() => "P",
			logger,
			() => "posix",
			() => true,
			() => true,
			null,
			() => ({ limit, pendingFor: (id) => perm.hasPendingFor(id) }),
		);
		return { handler, perm };
	}
	const spawnAsk = (consent: Record<string, unknown> = spawnConsent) =>
		({
			sessionId: "P",
			toolCall: { toolCallId: "c1", title: "Create Session" },
			options: [once, reject],
			_meta: { kiro: { toolId: "create_session", createSession: { location: "local", prompt: "Do X" }, consent } },
		}) as unknown as acp.RequestPermissionRequest;

	it("a create_session ask is answered and reserved", async () => {
		const { handler } = makeHandler();
		const p = handler.requestPermission(spawnAsk());
		expect(openSpawnCount(handler.getHelperRegistry())).toBe(1);
		expect(await p).toEqual({ outcome: { outcome: "selected", optionId: "accept" } });
	});
	it("an askRule create_session ask is neither answered nor reserved", async () => {
		const { handler, perm } = makeHandler();
		const p = handler.requestPermission(
			spawnAsk({ capability: "sessions", askType: "explicit", source: "agent-profile", alwaysAllowUnavailableReason: "ask_rule" }),
		);
		expect(openSpawnCount(handler.getHelperRegistry())).toBe(0);
		expect(await settled(p)).toBe("pending");
		expect(perm.hasPendingFor("P")).toBe(true);
	});
	it("at the limit it is rejected before Auto-allow", async () => {
		const { handler } = makeHandler(0);
		expect(await handler.requestPermission(spawnAsk())).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
		expect(openSpawnCount(handler.getHelperRegistry())).toBe(0);
	});
});
