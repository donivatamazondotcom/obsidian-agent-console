/**
 * I459 A3 follow-up: an oversize line that follows valid updates. The SDK
 * still dispatches the updates it parsed before the bad line, and then
 * `connection.closed` settles. So a teardown taken in the stdout cancel
 * callback (which retires the connection's callbacks) would drop them; the
 * reap belongs to `connection.closed` alone.
 *
 * Seam: the real SDK client connection over stdoutStream + filterUpdateKinds,
 * with registerClientHandlers on a recording handler (R4: only stdout faked).
 */
import { EventEmitter } from "events";
import { describe, expect, it } from "vitest";
import * as acp from "@agentclientprotocol/sdk";
import { registerClientHandlers, stdoutStream } from "../acp-client";
import { filterUpdateKinds } from "../update-kinds";
import type { AcpHandler } from "../acp-handler";

const enc = new TextEncoder();
const ok = (n: number) =>
	JSON.stringify({
		jsonrpc: "2.0",
		method: "session/update",
		params: {
			sessionId: "s",
			update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: String(n) } },
		},
	});

function connect(live: () => boolean) {
	const out = new EventEmitter();
	const seen: string[] = [];
	let cancelled = 0;
	const handler = {
		sessionUpdate: async (p: { update: { content: { text: string } } }) => {
			seen.push(p.update.content.text);
		},
	} as unknown as AcpHandler;
	const input = stdoutStream(out, () => {
		cancelled++;
	});
	const raw = acp.ndJsonStream(new WritableStream<Uint8Array>(), input, { maxMessageBytes: 300 });
	const connection = registerClientHandlers(acp.client({ name: "t" }), handler, live).connect({
		writable: raw.writable,
		readable: filterUpdateKinds(raw.readable),
	});
	return { out, seen, connection, cancelled: () => cancelled };
}

describe("I459 A3: updates queued before an oversize line", () => {
	it("are dispatched, and connection.closed settles after them", async () => {
		const c = connect(() => true);
		c.out.emit("data", enc.encode(`${ok(1)}\n${ok(2)}\n${"x".repeat(1000)}\n`));
		await c.connection.closed.catch(() => undefined);
		expect(c.cancelled()).toBe(1);
		expect(c.seen).toEqual(["1", "2"]);
	});

	it("mechanism: they would be dropped if the cancel callback retired the connection (why the reap waits for closed)", async () => {
		let live = true;
		const out = new EventEmitter();
		const seen: string[] = [];
		const handler = {
			sessionUpdate: async (p: { update: { content: { text: string } } }) => {
				seen.push(p.update.content.text);
			},
		} as unknown as AcpHandler;
		const input = stdoutStream(out, () => {
			live = false; // what reconcileProcessGone → killProcessTree does
		});
		const raw = acp.ndJsonStream(new WritableStream<Uint8Array>(), input, { maxMessageBytes: 300 });
		const connection = registerClientHandlers(acp.client({ name: "t" }), handler, () => live).connect({
			writable: raw.writable,
			readable: filterUpdateKinds(raw.readable),
		});
		out.emit("data", enc.encode(`${ok(1)}\n${ok(2)}\n${"x".repeat(1000)}\n`));
		await connection.closed.catch(() => undefined);
		expect(seen.length).toBeLessThan(2);
	});
});
