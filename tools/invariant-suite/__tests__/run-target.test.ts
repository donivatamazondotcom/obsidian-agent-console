/**
 * Driver selection for the invariant suite (I425): an isolated ST studio is
 * driven over st's CDP connection, a registered one over the obsidian CLI,
 * and every unreachable case is an error with the right hint instead of a
 * CLI call that can only fail or open the vault picker.
 */
import { describe, expect, it, vi } from "vitest";
import type { CdpTransport } from "../../screenshots/lib/cdp";
import { pickDriver, preflightName, resolveTarget } from "../run";

class StError extends Error {}

describe("pickDriver", () => {
	it("studio → cli", () => {
		expect(pickDriver("studio", { kind: "none" })).toBe("cli");
	});
	it("ST state → isolated", () => {
		expect(pickDriver("ST-x", { kind: "state" })).toBe("isolated");
	});
	it("ST registered → cli", () => {
		expect(pickDriver("ST-x", { kind: "registered" })).toBe("cli");
	});
	it("ST none → error naming the spawn command and --prune", () => {
		const r = pickDriver("ST-x", { kind: "none" });
		expect(r).toEqual({ error: expect.stringContaining("smoke-test-spawn.sh x") });
		expect((r as { error: string }).error).toContain("smoke-test-teardown.sh --prune");
	});
	it("ST isolated-down via marker → says isolated studio, st up hint", () => {
		const r = pickDriver("ST-x", { kind: "isolated-down", signal: "marker" }) as { error: string };
		expect(r.error).toContain("is an isolated studio with no instance state");
		expect(r.error).toContain("st.ts up x");
	});
	it("ST isolated-down via unregistered → states facts only, both hints", () => {
		const r = pickDriver("ST-x", { kind: "isolated-down", signal: "unregistered" }) as { error: string };
		expect(r.error).not.toContain("is an isolated studio");
		expect(r.error).toContain("isn't in your Obsidian vault list");
		expect(r.error).toContain("st.ts up x");
		expect(r.error).toContain("smoke-test-spawn.sh x");
	});
	it("other vault (allow-vault) → cli", () => {
		expect(pickDriver("anything", { kind: "none" })).toBe("cli");
	});
});

function fakeTransport(): CdpTransport & { calls: string[] } {
	const calls: string[] = [];
	return {
		calls,
		send: async (method: string, params: Record<string, unknown>) => {
			calls.push(`${method}:${String(params.expression ?? "")}`);
			return { result: { type: "string", value: "ST-x" } };
		},
	};
}

describe("resolveTarget", () => {
	it("bad worktree name → error, kind not computed", async () => {
		const kind = vi.fn();
		const r = await resolveTarget("ST-..", { kind, openIsolatedTransport: vi.fn() });
		expect(r).toEqual({ error: expect.stringContaining("bad worktree name") });
		expect(kind).not.toHaveBeenCalled();
		const r2 = await resolveTarget("ST-a/b", { kind, openIsolatedTransport: vi.fn() });
		expect("error" in r2).toBe(true);
		expect(kind).not.toHaveBeenCalled();
	});
	it("state → isolated Cdp; preflight runs over the transport", async () => {
		const t = fakeTransport();
		const close = vi.fn();
		const open = vi.fn(async () => ({ transport: t, port: 4242, close }));
		const r = await resolveTarget("ST-x", { kind: () => ({ kind: "state" }), openIsolatedTransport: open });
		if ("error" in r) throw new Error(r.error);
		expect(r.cdp.isolated).toBe(true);
		expect(r.label).toBe("isolated instance, port 4242");
		expect(open).toHaveBeenCalledWith("x");
		await expect(preflightName(r.cdp, "ST-x", false)).resolves.toBeNull();
		expect(t.calls[0]).toContain("Runtime.evaluate:window.app.vault.getName()");
		r.close();
		expect(close).toHaveBeenCalled();
	});
	it("none / isolated-down → error, opener not called", async () => {
		const open = vi.fn();
		for (const k of [{ kind: "none" as const }, { kind: "isolated-down" as const, signal: "unregistered" as const }]) {
			const r = await resolveTarget("ST-x", { kind: () => k, openIsolatedTransport: open });
			expect("error" in r).toBe(true);
		}
		expect(open).not.toHaveBeenCalled();
	});
	it("opener throws an StError → { error } with its message", async () => {
		const open = vi.fn(async () => {
			throw new StError("ST-x isn't up (status: dead); run: npx tsx tools/smoke-test/st.ts up x");
		});
		const r = await resolveTarget("ST-x", { kind: () => ({ kind: "state" }), openIsolatedTransport: open, isStError: (e) => e instanceof StError });
		expect(r).toEqual({ error: expect.stringContaining("isn't up") });
	});
	it("opener throws a non-StError → propagates", async () => {
		const open = vi.fn(async () => {
			throw new TypeError("boom");
		});
		await expect(resolveTarget("ST-x", { kind: () => ({ kind: "state" }), openIsolatedTransport: open, isStError: (e) => e instanceof StError })).rejects.toThrow("boom");
	});
	it("registered → CLI Cdp with a command timeout", async () => {
		const r = await resolveTarget("ST-x", { kind: () => ({ kind: "registered" }), openIsolatedTransport: vi.fn() });
		if ("error" in r) throw new Error(r.error);
		expect(r.cdp.isolated).toBe(false);
		expect(r.label).toBe("obsidian CLI");
		expect((r.cdp as unknown as { commandTimeoutMs?: number }).commandTimeoutMs).toBe(15000);
	});
	it("studio skips the kind check", async () => {
		const kind = vi.fn();
		const r = await resolveTarget("studio", { kind, openIsolatedTransport: vi.fn() });
		expect("error" in r).toBe(false);
		expect(kind).not.toHaveBeenCalled();
	});
});

describe("preflightName", () => {
	const failing = { evaluate: async () => { throw new Error("no answer"); } };
	it("CLI path on ST-* adds the st up suffix", async () => {
		const msg = await preflightName(failing as never, "ST-x", true);
		expect(msg).toContain("is it open in Obsidian?");
		expect(msg).toContain("If ST-x is an isolated studio, run: npx tsx tools/smoke-test/st.ts up x");
	});
	it("CLI path on studio has no suffix", async () => {
		const msg = await preflightName(failing as never, "studio", true);
		expect(msg).not.toContain("st.ts up");
	});
	it("name mismatch is reported", async () => {
		const msg = await preflightName({ evaluate: async () => "other" } as never, "ST-x", false);
		expect(msg).toContain("Vault mismatch");
	});
});
