/**
 * Guard (passes before and after I425): the invariant probes need no obsidian
 * CLI verb in isolated mode. Every call they make arrives on the CDP
 * transport as Runtime.evaluate, and no binary is spawned.
 */
import { describe, expect, it } from "vitest";
import { Cdp, type CdpTransport } from "../../screenshots/lib/cdp";
import { ensureChatViewOpen, invariants } from "../lib/invariants";

describe("invariant probes over a CDP transport", () => {
	it("ensureChatViewOpen and INV-4 use only Runtime.evaluate", async () => {
		const methods: string[] = [];
		const transport: CdpTransport = {
			send: async (method, params) => {
				methods.push(method);
				const expr = String(params.expression ?? "");
				let value: unknown = true;
				if (expr.includes("getLeavesOfType")) value = 1;
				else if (!expr.includes("querySelector")) value = null;
				return { result: { type: typeof value, value } };
			},
		};
		const cdp = new Cdp({ binary: "/nonexistent/obsidian", vault: "ST-x", transport });
		await ensureChatViewOpen(cdp);
		const inv4 = invariants.find((i) => i.id === "INV-4");
		if (!inv4) throw new Error("INV-4 missing");
		await inv4.run(cdp).catch(() => undefined); // result shape irrelevant; the path is the point
		expect(methods.length).toBeGreaterThan(0);
		expect(new Set(methods)).toEqual(new Set(["Runtime.evaluate"]));
	});
});
