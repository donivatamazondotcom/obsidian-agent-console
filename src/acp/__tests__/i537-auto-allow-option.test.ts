/**
 * I537: Auto-allow answers only a one-time allow, never a standing grant
 * and never a no. When the agent offers no one-time allow, the user is
 * asked. An empty option list is answered `cancelled` without a row.
 *
 * I536 D4 delta: Kiro V3's end-of-turn "Review changes" ask
 * (`_meta.kiro.type: "turn_approval"`, sent only with Autopilot off) is
 * Autopilot's to decide, so Auto-allow never answers it.
 *
 * Seams (R2): `PermissionManager.request` and the handler's public
 * `requestPermission`, as AcpClient wires them. Option lists are the probed
 * ones (2026-12-23, kiro-cli 3.14.1-nightly.3) where noted.
 *
 * Specs: [[I537 fix plan – Auto-allow answers only once]],
 * [[I536 fix plan – D4 carry-over delta]].
 */
import { describe, expect, it, vi } from "vitest";
import * as acp from "@agentclientprotocol/sdk";

import { AcpHandler } from "../acp-handler";
import { deriveAutoAllowOption, PermissionManager } from "../permission-handler";
import { isAgentOwnedAsk } from "../kiro-session-parsers";
import { openSpawnCount } from "../helper-sessions";
import type { SessionUpdate } from "../../types/session";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];
const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

const once = { optionId: "accept", name: "Allow", kind: "allow_once" } as const;
const always = { optionId: "always-accept", name: "Always allow", kind: "allow_always" } as const;
const rejectOnce = { optionId: "reject", name: "Deny", kind: "reject_once" } as const;
const rejectAlways = { optionId: "always-reject", name: "Always deny", kind: "reject_always" } as const;

function ask(
	options: acp.PermissionOption[],
	meta?: Record<string, unknown>,
	toolCallId = "t1",
): acp.RequestPermissionRequest {
	return {
		sessionId: "P",
		toolCall: { toolCallId, title: "Write File", status: "pending" },
		options,
		...(meta ? { _meta: meta } : {}),
	} as acp.RequestPermissionRequest;
}

/** The probed V3 end-of-turn review (Autopilot off). */
const turnApproval = (spelling: "type" | "askKind" = "type") =>
	ask(
		[
			{ optionId: "accept", name: "Accept changes", kind: "allow_once" },
			{ optionId: "reject", name: "Reject changes", kind: "reject_once" },
		],
		{ kiro: { [spelling]: "turn_approval", executionId: "e1", askId: "pr-1" } },
		"review-1",
	);

function manager(autoAllow: boolean) {
	const updates: SessionUpdate[] = [];
	const m = new PermissionManager({ onSessionUpdate: (u) => updates.push(u) }, () => autoAllow);
	return { m, updates };
}

const rowIds = (updates: SessionUpdate[]) =>
	updates
		.filter((u) => u.type === "tool_call" || u.type === "tool_call_update")
		.map((u) => (u as { toolCallId: string }).toolCallId);

async function settled<T>(p: Promise<T>): Promise<T | "pending"> {
	return Promise.race([p, new Promise<"pending">((r) => setTimeout(() => r("pending"), 0))]);
}

describe("deriveAutoAllowOption (I537)", () => {
	it("picks the one-time allow even when a standing allow is listed first", () => {
		expect(deriveAutoAllowOption([always, once, rejectOnce])).toBe("accept");
	});
	it("returns null when the only allow is a standing one", () => {
		expect(deriveAutoAllowOption([always, rejectOnce])).toBeNull();
	});
	it("returns null when no allow is offered", () => {
		expect(deriveAutoAllowOption([rejectOnce, rejectAlways])).toBeNull();
		expect(deriveAutoAllowOption([])).toBeNull();
	});
	it("never reads names", () => {
		expect(deriveAutoAllowOption([{ optionId: "x", kind: "other", name: "Allow" } as never])).toBeNull();
	});
});

describe("PermissionManager.request with Auto-allow on (I537)", () => {
	it("T1: answers the one-time allow at once, with no row", async () => {
		const { m, updates } = manager(true);
		const res = await m.request(ask([always, once, rejectOnce]));
		expect(res).toEqual({ outcome: { outcome: "selected", optionId: "accept" } });
		expect(rowIds(updates)).toEqual([]);
	});

	it("T2: a standing allow alone is shown to the user and waits for their answer", async () => {
		const { m, updates } = manager(true);
		const p = m.request(ask([always, rejectOnce]));
		expect(await settled(p)).toBe("pending");
		expect(rowIds(updates)).toContain("t1");
		expect(m.hasPendingFor("P")).toBe(true);
	});

	it("T3: a list with no allow is shown, never answered no silently", async () => {
		const { m } = manager(true);
		const p = m.request(ask([rejectOnce]));
		expect(await settled(p)).toBe("pending");
		expect(m.hasPendingFor("P")).toBe(true);
	});

	it("T5: an empty option list is answered cancelled at once, Auto-allow on or off, with no row", async () => {
		for (const on of [true, false]) {
			const { m, updates } = manager(on);
			expect(await settled(m.request(ask([])))).toEqual({ outcome: { outcome: "cancelled" } });
			expect(rowIds(updates)).toEqual([]);
			expect(m.hasPendingFor("P")).toBe(false);
		}
	});

	it("T8: a V3 ask whose only allow is standing (with consent meta) is not answered", async () => {
		const { m } = manager(true);
		const p = m.request(
			ask([always, rejectOnce], {
				kiro: { toolId: "fs_write", consent: { capability: "fs_write", scopes: ["session"] } },
			}),
		);
		expect(await settled(p)).toBe("pending");
	});
});

describe("Kiro V3's end-of-turn review is Autopilot's (I536 D4 delta, D4-T10)", () => {
	it("isAgentOwnedAsk recognizes both probed meta spellings and nothing else", () => {
		expect(isAgentOwnedAsk(turnApproval("type"))).toBe(true);
		expect(isAgentOwnedAsk(turnApproval("askKind"))).toBe(true);
		expect(isAgentOwnedAsk(ask([once], { kiro: { askKind: "tool_call_approval", toolId: "fs_write" } }))).toBe(false);
		expect(isAgentOwnedAsk(ask([once]))).toBe(false);
	});

	it("with Auto-allow on, the review waits for the user while a tool ask beside it is answered", async () => {
		const { m, updates } = manager(true);
		const review = m.request(turnApproval());
		const tool = m.request(ask([once, rejectOnce], { kiro: { askKind: "tool_call_approval" } }, "t2"));
		expect(await settled(tool)).toEqual({ outcome: { outcome: "selected", optionId: "accept" } });
		expect(await settled(review)).toBe("pending");
		expect(rowIds(updates)).toContain("review-1");
		expect(rowIds(updates)).not.toContain("t2");
	});
});

describe("through AcpHandler.requestPermission (I537 T1, T2, T6)", () => {
	function makeHandler() {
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
			} as unknown as Terminals,
			() => "/w",
			() => "P",
			logger,
			() => "posix",
			() => true,
			() => true,
			null,
			() => ({ limit: null, pendingFor: (id) => perm.hasPendingFor(id) }),
		);
		return { handler, perm };
	}
	const spawnAsk = (options: acp.PermissionOption[]) =>
		({
			sessionId: "P",
			toolCall: { toolCallId: "c1", title: "Create Session" },
			options,
			_meta: { kiro: { toolId: "create_session", createSession: { location: "local", prompt: "x" } } },
		}) as unknown as acp.RequestPermissionRequest;

	it("T1: a standing-first list is answered with the one-time allow", async () => {
		const { handler } = makeHandler();
		expect(await settled(handler.requestPermission(ask([always, once, rejectOnce])))).toEqual({
			outcome: { outcome: "selected", optionId: "accept" },
		});
	});

	it("T2: a standing-only list waits for the user", async () => {
		const { handler, perm } = makeHandler();
		expect(await settled(handler.requestPermission(ask([always, rejectOnce])))).toBe("pending");
		expect(perm.hasPendingFor("P")).toBe(true);
	});

	it("T6: a spawn ask with no one-time allow is enqueued and reserves nothing until answered", async () => {
		const { handler, perm } = makeHandler();
		const p = handler.requestPermission(spawnAsk([always, rejectOnce]));
		expect(await settled(p)).toBe("pending");
		expect(perm.hasPendingFor("P")).toBe(true);
		expect(openSpawnCount(handler.getHelperRegistry())).toBe(0);
	});
});
