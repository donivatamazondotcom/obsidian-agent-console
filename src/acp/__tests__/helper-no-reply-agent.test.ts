/**
 * I415 fix (a) §3, "Telling the agent": the runtime count of owing turn
 * ends the parent's agent hasn't been told about.
 *
 * Seams (R2): the pure `recordMarker` / `recordHelperNotify` /
 * `listNoReplies` / `markNoRepliesNoted`, the handler's public
 * `sessionNotify` / `sessionUpdate` / `helperNoReplies`, and
 * `AcpClient.helperNoReplies` / `markNoRepliesNoted` on an attached client.
 * Literals (R5).
 */
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpHandler } from "../acp-handler";
import { AcpClient } from "../acp-client";
import { PermissionManager } from "../permission-handler";
import {
	EMPTY_HELPER_REGISTRY,
	linkHelper,
	listNoReplies,
	markNoRepliesNoted,
	recordHelperNotify,
	recordMarker,
	type HelperRegistry,
	KIRO_V3_TRAITS,
} from "../helper-sessions";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];

const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

const start = (turnId: string) => ({ type: "engine_turn", phase: "start", turnId }) as const;
const end = (turnId: string, stopReason = "end_turn") =>
	({ type: "engine_turn", phase: "end", turnId, stopReason }) as const;
const title = (id: string) => `T-${id}`;

/** P→H, H's turn, H ends without messaging P. */
function silentEnd(reg: HelperRegistry, h: string, turn: string): HelperRegistry {
	reg = recordHelperNotify(reg, "P", h);
	reg = recordMarker(reg, h, start(turn)).registry;
	return recordMarker(reg, h, end(turn), 1).registry;
}

describe("the no-reply count (pure)", () => {
	const linked = (h = "H", at = 1) => linkHelper(EMPTY_HELPER_REGISTRY, h, "P", at, KIRO_V3_TRAITS);

	it("an owing end raises the count; a second owing end raises it again", () => {
		let reg = silentEnd(linked(), "H", "t1");
		expect(listNoReplies(reg, "P", title)).toEqual([{ sessionId: "H", title: "T-H", count: 1, epoch: 0 }]);
		reg = silentEnd(reg, "H", "t2");
		expect(listNoReplies(reg, "P", title)[0].count).toBe(2);
	});

	it("an end that doesn't owe raises nothing", () => {
		let reg = recordMarker(linked(), "H", start("t1")).registry;
		reg = recordMarker(reg, "H", end("t1"), 1).registry;
		expect(listNoReplies(reg, "P", title)).toEqual([]);
	});

	it("a helper→parent notify zeroes it and raises the epoch; to a sibling leaves it", () => {
		let reg = silentEnd(linked(), "H", "t1");
		reg = recordHelperNotify(reg, "H", "S");
		expect(listNoReplies(reg, "P", title)[0].count).toBe(1);
		reg = recordHelperNotify(reg, "H", "P");
		expect(listNoReplies(reg, "P", title)).toEqual([]);
		reg = silentEnd(reg, "H", "t2");
		expect(listNoReplies(reg, "P", title)).toEqual([{ sessionId: "H", title: "T-H", count: 1, epoch: 1 }]);
	});

	it("lists only direct helpers of the given chat, newest link first", () => {
		let reg = linkHelper(linked("A", 10), "B", "P", 20, KIRO_V3_TRAITS);
		reg = linkHelper(reg, "C", "A", 30, KIRO_V3_TRAITS);
		reg = silentEnd(reg, "A", "a1");
		reg = silentEnd(reg, "B", "b1");
		reg = recordHelperNotify(reg, "A", "C");
		reg = recordMarker(reg, "C", start("c1")).registry;
		reg = recordMarker(reg, "C", end("c1"), 1).registry;
		expect(listNoReplies(reg, "P", title).map((e) => e.sessionId)).toEqual(["B", "A"]);
		expect(listNoReplies(reg, "A", title).map((e) => e.sessionId)).toEqual(["C"]);
	});

	it("a mark with the build's epoch subtracts the build's count; a later end stays", () => {
		let reg = silentEnd(linked(), "H", "t1");
		const built = listNoReplies(reg, "P", title);
		reg = silentEnd(reg, "H", "t2");
		reg = markNoRepliesNoted(reg, built);
		expect(listNoReplies(reg, "P", title)[0].count).toBe(1);
	});

	it("a mark after the epoch changed leaves the helper as it is", () => {
		let reg = silentEnd(linked(), "H", "t1");
		const built = listNoReplies(reg, "P", title);
		reg = recordHelperNotify(reg, "H", "P");
		reg = silentEnd(reg, "H", "t2");
		reg = markNoRepliesNoted(reg, built);
		expect(listNoReplies(reg, "P", title)).toEqual([{ sessionId: "H", title: "T-H", count: 1, epoch: 1 }]);
	});
});

function makeHandler(current: string | null) {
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
		() => current,
		logger,
		() => "posix",
		() => true,
		() => true,
		null,
		() => ({ limit: null, pendingFor: () => false }),
	);
	return handler;
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string) => marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason: "end_turn" }, stopReason: "end_turn" });
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: `c-${helper}`,
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});

describe("the handler counts and names (wiring)", () => {
	it("a silent helper is listed with the panel's title rule, then marked", async () => {
		const h = makeHandler("P");
		h.setHelperTitleResolver((id, engine) => `Renamed ${id} (${engine ?? "none"})`);
		await h.sessionNotify({ sessionId: "H", callerSessionId: "P", message: "task" });
		await h.sessionUpdate(upd("H", tstart("t1")));
		await h.sessionUpdate(upd("P", linkOutput("H")));
		await h.sessionUpdate(upd("H", tend("t1")));
		const list = h.helperNoReplies("P");
		expect(list).toEqual([{ sessionId: "H", title: "Renamed H (none)", count: 1, epoch: 0 }]);
		h.markNoRepliesNoted(list);
		expect(h.helperNoReplies("P")).toEqual([]);
	});

	it("a process reset drops the count", async () => {
		const h = makeHandler("P");
		await h.sessionNotify({ sessionId: "H", callerSessionId: "P", message: "task" });
		await h.sessionUpdate(upd("H", tstart("t1")));
		await h.sessionUpdate(upd("P", linkOutput("H")));
		await h.sessionUpdate(upd("H", tend("t1")));
		h.resetProcessTracking("ended-by-plugin");
		expect(h.helperNoReplies("P")).toEqual([]);
	});
});

describe("AcpClient reads and marks on the process that runs the tab", () => {
	it("an attached client goes to its parent's handler; an owner to its own", () => {
		const calls: string[] = [];
		const handlerOf = (name: string) => ({
			helperNoReplies: (id: string) => {
				calls.push(`${name}:list:${id}`);
				return [];
			},
			markNoRepliesNoted: () => calls.push(`${name}:mark`),
		});
		const parent = { attachedTo: null, handler: handlerOf("parent") };
		const attached = { attachedTo: parent, handler: handlerOf("own") };
		AcpClient.prototype.helperNoReplies.call(attached as unknown as AcpClient, "H");
		AcpClient.prototype.markNoRepliesNoted.call(attached as unknown as AcpClient, []);
		AcpClient.prototype.helperNoReplies.call(parent as unknown as AcpClient, "P");
		expect(calls).toEqual(["parent:list:H", "parent:mark", "parent:list:P"]);
	});
});
