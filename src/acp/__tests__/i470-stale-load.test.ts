/**
 * I470 change 2: a `session/load` or `session/resume` that answers after the
 * client moved on must not name its session again.
 *
 * Seam (R2): the real AcpClient public API. Only the ACP connection (the
 * declared `acp/` port, R4) is faked; each load / resume waits on a gate the
 * test opens. The outcome asserted (R3) is `getSessionId()`, which the §1
 * holder lookup's client clause reads. Literal ids (R5).
 *
 * Spec: [[I470 fix plan]] § Proposed solution 2.
 */
import { describe, expect, it, vi } from "vitest";
import * as acp from "@agentclientprotocol/sdk";
import { AcpClient } from "../acp-client";
import type AgentClientPlugin from "../../plugin";

type Seams = { connection: unknown };

function makeClient() {
	const plugin = {
		settings: { windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: () => false,
	} as unknown as AgentClientPlugin;
	const client = new AcpClient(plugin);
	const gates: Array<() => void> = [];
	let counter = 0;
	const request = vi.fn(async (method: string) => {
		switch (method) {
			case acp.methods.agent.session.new:
				counter += 1;
				return { sessionId: `sess_new_${counter}` };
			case acp.methods.agent.session.load:
			case acp.methods.agent.session.resume:
				await new Promise<void>((resolve) => gates.push(resolve));
				return {};
			default:
				return {};
		}
	});
	(client as unknown as Seams).connection = {
		agent: { request, notify: vi.fn(async () => undefined) },
	};
	const openGate = async () => {
		const open = gates.shift();
		if (!open) throw new Error("no request waiting");
		open();
		await new Promise((r) => setTimeout(r, 0));
	};
	return { client, openGate };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("I470 a stale load or resume can't rebind the client", () => {
	for (const kind of ["load", "resume"] as const) {
		const start = (client: AcpClient) =>
			kind === "load"
				? client.loadSession("sess_B", "/tmp")
				: client.resumeSession("sess_B", "/tmp");

		it(`${kind}: answers after forgetSessionId → the client names nothing`, async () => {
			const { client, openGate } = makeClient();
			const pending = start(client);
			await flush();
			expect(client.getSessionId()).toBe("sess_B");
			client.forgetSessionId("sess_B");
			await openGate();
			await pending;
			expect(client.getSessionId()).toBeNull();
		});

		it(`${kind}: answers after a newer session/new → the client keeps the new session`, async () => {
			const { client, openGate } = makeClient();
			const pending = start(client);
			await flush();
			const { sessionId } = await client.newSession("/tmp");
			expect(sessionId).toBe("sess_new_1");
			await openGate();
			await pending;
			expect(client.getSessionId()).toBe("sess_new_1");
		});

		it(`${kind}: answers after disconnect → the client names nothing`, async () => {
			const { client, openGate } = makeClient();
			const pending = start(client);
			await flush();
			await client.disconnect();
			await openGate();
			await pending.catch(() => undefined);
			expect(client.getSessionId()).toBeNull();
		});

		it(`${kind}: a normal answer still names the session`, async () => {
			const { client, openGate } = makeClient();
			const pending = start(client);
			await flush();
			await openGate();
			await pending;
			expect(client.getSessionId()).toBe("sess_B");
		});
	}
});
