/**
 * I459 Part A: SDK 2.15 transport behavior.
 *
 * - A3: the agent's stdout stream stops reading when the SDK cancels it
 *   (an incoming message over its 32 MiB limit), instead of enqueueing on a
 *   cancelled controller.
 * - A5: a recorded connection loss shows one error banner, whichever teardown
 *   callback reaches reconcileProcessGone first.
 * - A7: session/update kinds the stable schema rejects are dropped at the
 *   transport (the SDK would log a console error for each one).
 */

import { EventEmitter } from "events";
import { readFileSync } from "fs";
import { join } from "path";
import { describe, it, expect, vi } from "vitest";
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { AcpClient, stdoutStream } from "../acp-client";
import { filterUpdateKinds, STABLE_UPDATE_KINDS } from "../update-kinds";
import type AgentClientPlugin from "../../plugin";

function makeClient(): AcpClient {
	const plugin = {
		settings: {},
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: () => false,
	} as unknown as AgentClientPlugin;
	return new AcpClient(plugin);
}

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	isInitializedFlag: boolean;
	currentSessionId: string | null;
	connectionLoss: unknown;
	recordConnectionLoss: (
		proc: ChildProcess,
		agent: { id: string; name: string },
		reason: unknown,
	) => void;
	reconcileProcessGone: (proc: ChildProcess) => void;
	killProcessTree: () => void;
	handler: { emitSessionUpdate: (u: unknown) => void };
};

function fakeStdout() {
	const em = new EventEmitter();
	return Object.assign(em, {
		listeners: (e: string) => em.listenerCount(e),
	});
}

const enc = new TextEncoder();

describe("I459 A3: stdoutStream", () => {
	it("passes data through and closes on end", async () => {
		const out = fakeStdout();
		const stream = stdoutStream(out, () => {});
		const reader = stream.getReader();
		out.emit("data", enc.encode("a"));
		out.emit("end");
		const first = await reader.read();
		expect(new TextDecoder().decode(first.value)).toBe("a");
		expect((await reader.read()).done).toBe(true);
	});

	it("detaches its stdout listeners and reports the reason when cancelled", async () => {
		const out = fakeStdout();
		const onCancel = vi.fn();
		const stream = stdoutStream(out, onCancel);
		const reader = stream.getReader();
		expect(out.listeners("data")).toBe(1);
		const reason = new Error("boom");
		await reader.cancel(reason);
		expect(out.listeners("data")).toBe(0);
		expect(out.listeners("end")).toBe(0);
		expect(onCancel).toHaveBeenCalledWith(reason);
		// More data after the cancel must not throw.
		expect(() => out.emit("data", enc.encode("late"))).not.toThrow();
	});

	it("is cancelled by the SDK on an oversize message, through the update filter", async () => {
		const out = fakeStdout();
		const onCancel = vi.fn();
		const input = stdoutStream(out, onCancel);
		const sink = new WritableStream<Uint8Array>();
		const stream = acp.ndJsonStream(sink, input, { maxMessageBytes: 300 });
		const reader = filterUpdateKinds(stream.readable).getReader();
		const ok = (n: number) =>
			JSON.stringify({
				jsonrpc: "2.0",
				method: "session/update",
				params: {
					sessionId: "s",
					update: {
						sessionUpdate: "agent_message_chunk",
						content: { type: "text", text: String(n) },
					},
				},
			});
		// Two valid updates, then one line over the limit.
		out.emit("data", enc.encode(`${ok(1)}\n${ok(2)}\n${"x".repeat(1000)}\n`));
		const a = await reader.read();
		const b = await reader.read();
		expect(a.done).toBe(false);
		expect(b.done).toBe(false);
		await expect(reader.read()).rejects.toBeInstanceOf(acp.MessageTooLargeError);
		expect(onCancel).toHaveBeenCalledTimes(1);
		expect(onCancel.mock.calls[0][0]).toBeInstanceOf(acp.MessageTooLargeError);
		expect(out.listeners("data")).toBe(0);
	});
});

describe("I459 A6: non-JSON stdout", () => {
	it("skips a login-shell banner line, answers it with a parse error, and reads the JSON after it", async () => {
		const out = fakeStdout();
		const written: string[] = [];
		const sink = new WritableStream<Uint8Array>({
			write(chunk) {
				written.push(new TextDecoder().decode(chunk));
			},
		});
		const stream = acp.ndJsonStream(sink, stdoutStream(out, () => {}));
		const reader = stream.readable.getReader();
		const response = { jsonrpc: "2.0", id: 1, result: { protocolVersion: 1 } };
		out.emit("data", enc.encode(`Last login: Thu Dec 17 on ttys001\n${JSON.stringify(response)}\n`));
		const { value } = await reader.read();
		expect(value).toEqual(response);
		await vi.waitFor(() => expect(written.join("")).toContain("-32700"));
	});
});

describe("I459 A5: connection-loss banner", () => {
	function setup() {
		const client = makeClient();
		const c = client as unknown as Internals;
		const proc = { pid: 7, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
		vi.spyOn(c, "killProcessTree").mockImplementation(() => {
			c.agentProcess = null;
		});
		const emit = vi.spyOn(c.handler, "emitSessionUpdate");
		c.agentProcess = proc;
		c.connection = { agent: {} };
		c.isInitializedFlag = true;
		c.currentSessionId = "sess-1";
		return { client, c, proc, emit };
	}

	it("emits one banner with the size and the session id, then a second reconcile is a no-op", () => {
		const { c, proc, emit } = setup();
		c.recordConnectionLoss(
			proc,
			{ id: "claude-code-acp", name: "Claude Code" },
			new acp.MessageTooLargeError(32 * 1024 * 1024),
		);
		c.reconcileProcessGone(proc);
		c.reconcileProcessGone(proc); // connection.closed arriving after the cancel
		const banners = emit.mock.calls.filter(
			([u]) => (u as { type: string }).type === "process_error",
		);
		expect(banners).toHaveLength(1);
		const update = banners[0][0] as {
			sessionId: string;
			error: { agentId: string; message: string };
		};
		expect(update.sessionId).toBe("sess-1");
		expect(update.error.agentId).toBe("claude-code-acp");
		expect(update.error.message).toContain("Claude Code");
		expect(update.error.message).toContain("32 MiB");
		expect(c.isInitializedFlag).toBe(false);
	});

	it("names another give-up reason as given", () => {
		const { c, proc, emit } = setup();
		c.recordConnectionLoss(proc, { id: "a", name: "Agent" }, new Error("stream broke"));
		c.reconcileProcessGone(proc);
		const update = emit.mock.calls[0][0] as { error: { message: string } };
		expect(update.error.message).toContain("stream broke");
	});

	it("shows no banner for a teardown with no recorded reason", () => {
		const { c, proc, emit } = setup();
		c.reconcileProcessGone(proc);
		expect(emit).not.toHaveBeenCalled();
	});

	it("ignores a loss recorded for a superseded process", () => {
		const { c, proc, emit } = setup();
		const old = { pid: 1 } as unknown as ChildProcess;
		c.recordConnectionLoss(old, { id: "a", name: "Agent" }, new Error("x"));
		c.reconcileProcessGone(proc);
		expect(emit).not.toHaveBeenCalled();
	});
});

describe("I459 A7: update-kind filter", () => {
	function source(messages: unknown[], end: "close" | Error = "close") {
		// Pull-based: controller.error() would discard queued chunks.
		let i = 0;
		return new ReadableStream<acp.AnyMessage>(
			{
				pull(controller) {
					if (i < messages.length) {
						controller.enqueue(messages[i++] as acp.AnyMessage);
					} else if (end === "close") {
						controller.close();
					} else {
						controller.error(end);
					}
				},
			},
			{ highWaterMark: 0 },
		);
	}
	const update = (kind: string) => ({
		jsonrpc: "2.0",
		method: "session/update",
		params: { sessionId: "s", update: { sessionUpdate: kind } },
	});

	async function drain(stream: ReadableStream<acp.AnyMessage>) {
		const got: unknown[] = [];
		const reader = stream.getReader();
		for (;;) {
			const { value, done } = await reader.read();
			if (done) return got;
			got.push(value);
		}
	}

	it("drops unknown and unstable-only kinds, passes the rest, and closes at the end", async () => {
		const log = vi.fn();
		const req = { jsonrpc: "2.0", id: 1, method: "session/request_permission", params: {} };
		const got = await drain(
			filterUpdateKinds(
				source([
					update("agent_message_chunk"),
					update("prompt_suggestions_update"),
					update("kiro_custom_thing"),
					update("prompt_suggestions_update"),
					req,
					update("usage_update"),
				]),
				log,
			),
		);
		expect(got).toEqual([update("agent_message_chunk"), req, update("usage_update")]);
		// Once per kind per stream.
		expect(log).toHaveBeenCalledTimes(2);
	});

	it("delivers what it passed before a source error, then errors", async () => {
		const err = new Error("read failed");
		const reader = filterUpdateKinds(
			source([update("agent_message_chunk"), update("plan")], err),
		).getReader();
		expect((await reader.read()).done).toBe(false);
		expect((await reader.read()).done).toBe(false);
		await expect(reader.read()).rejects.toBe(err);
	});

	it("matches the SDK's stable SessionUpdate kinds", () => {
		const schemaPath = join(
			process.cwd(),
			"node_modules/@agentclientprotocol/sdk/schema/v1/schema.json",
		);
		const schema = JSON.parse(readFileSync(schemaPath, "utf8")) as {
			$defs: { SessionUpdate: { oneOf: { properties: { sessionUpdate: { const: string } } }[] } };
		};
		const kinds = schema.$defs.SessionUpdate.oneOf.map(
			(o) => o.properties.sessionUpdate.const,
		);
		expect([...STABLE_UPDATE_KINDS].sort()).toEqual([...kinds].sort());
	});
});
