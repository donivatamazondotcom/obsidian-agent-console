import { describe, it, expect, vi } from "vitest";
import { retireLiveSession } from "../retire-live-session";

/**
 * I210 — the executor for decideSessionIntent's `retire` field. It runs the
 * one side effect the decision names, and falls back to a respawn when
 * session/close fails, because a leaked MCP set costs more than a respawn.
 */
function port(closeImpl?: () => Promise<void>) {
	const calls: string[] = [];
	return {
		calls,
		port: {
			closeLiveSession: vi.fn(async () => {
				calls.push("close");
				if (closeImpl) await closeImpl();
			}),
			respawn: vi.fn(async () => {
				calls.push("respawn");
			}),
			warn: vi.fn(),
		},
	};
}

describe("retireLiveSession", () => {
	it("none → touches nothing", async () => {
		const p = port();
		await expect(retireLiveSession("none", p.port)).resolves.toBe("none");
		expect(p.calls).toEqual([]);
	});

	it("close → closes the session, no respawn", async () => {
		const p = port();
		await expect(retireLiveSession("close", p.port)).resolves.toBe("closed");
		expect(p.calls).toEqual(["close"]);
	});

	it("respawn → respawns, never sends session/close", async () => {
		const p = port();
		await expect(retireLiveSession("respawn", p.port)).resolves.toBe(
			"respawned",
		);
		expect(p.calls).toEqual(["respawn"]);
	});

	it("close that rejects → falls back to a respawn and warns", async () => {
		const p = port(async () => {
			throw new Error("session/close failed");
		});
		await expect(retireLiveSession("close", p.port)).resolves.toBe(
			"respawned-after-close-failed",
		);
		expect(p.calls).toEqual(["close", "respawn"]);
		expect(p.port.warn).toHaveBeenCalledOnce();
	});
});

/**
 * b3 code review M2 (§7): the forced respawn is re-read at the retire step,
 * so a helper that linked while a confirm was open isn't left working under
 * a closed parent, and the user gets the "Stopped" line.
 */
describe("retireLiveSession with a helper linked by now (b3 §7)", () => {
	function helperPort(linked: boolean, working: number) {
		const p = port();
		const stopped: number[] = [];
		return {
			...p,
			stopped,
			port: {
				...p.port,
				hasLinkedHelpers: () => linked,
				countWorkingHelpers: () => working,
				onHelpersStopped: (n: number) => stopped.push(n),
			},
		};
	}

	it("close becomes a respawn and reports the stopped helpers", async () => {
		const p = helperPort(true, 1);
		await expect(retireLiveSession("close", p.port)).resolves.toBe("respawned");
		expect(p.calls).toEqual(["respawn"]);
		expect(p.stopped).toEqual([1]);
	});

	it("none (no live session) becomes a respawn too", async () => {
		const p = helperPort(true, 2);
		await expect(retireLiveSession("none", p.port)).resolves.toBe("respawned");
		expect(p.calls).toEqual(["respawn"]);
		expect(p.stopped).toEqual([2]);
	});

	it("with no helper linked, close still closes", async () => {
		const p = helperPort(false, 0);
		await expect(retireLiveSession("close", p.port)).resolves.toBe("closed");
		expect(p.calls).toEqual(["close"]);
		expect(p.stopped).toEqual([]);
	});
});
