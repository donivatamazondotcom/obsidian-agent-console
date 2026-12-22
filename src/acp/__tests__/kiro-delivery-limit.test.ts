import { describe, expect, it } from "vitest";
import type { AgentConfig } from "../acp-client";
import { buildClientCapabilities, KIRO_HELPER_DELIVERY_LIMIT } from "../kiro-v3";

// Agent-Spawned Sessions §4 Message cap (T1, T1b; probes T16, T18).
const cfg = (extra: Partial<AgentConfig> = {}): AgentConfig =>
	({
		id: "kiro",
		displayName: "Kiro",
		command: "kiro-cli",
		args: ["acp"],
		workingDirectory: "/vault",
		kiroEngine: "v3",
		...extra,
	}) as AgentConfig;

describe("initialize message cap (T1, T1b)", () => {
	it("T1: no kiroDeliveryLimit → initialize params byte-identical to today's", () => {
		expect(JSON.stringify(buildClientCapabilities(cfg(), { a2ui: 1 }))).toBe(
			JSON.stringify({
				fs: { readTextFile: false, writeTextFile: false },
				terminal: true,
				// [[Claude Code Helpers]] U11: every agent declares ACP child sessions.
				subagents: {},
				_meta: { a2ui: 1, kiro: { hooks: { enabled: true, v2: true }, openExternalUrl: true } },
			}),
		);
	});

	it("T1b: the limit goes under _meta.kiro.settings.sendMessage beside hooks and openExternalUrl, never at top-level _meta", () => {
		const caps = buildClientCapabilities(cfg({ kiroDeliveryLimit: KIRO_HELPER_DELIVERY_LIMIT }));
		expect(caps._meta).toEqual({
			kiro: {
				hooks: { enabled: true, v2: true },
				openExternalUrl: true,
				settings: { sendMessage: { deliveryLimit: 200 } },
			},
		});
		expect(caps._meta).not.toHaveProperty("settings");
	});

	it("V2 never carries it; a non-positive or non-integer limit is not sent", () => {
		expect(buildClientCapabilities(cfg({ kiroEngine: "v2", kiroDeliveryLimit: 200 }))._meta).not.toHaveProperty("kiro");
		for (const bad of [0, -1, 1.5, Number.NaN]) {
			expect(buildClientCapabilities(cfg({ kiroDeliveryLimit: bad }))._meta?.kiro).not.toHaveProperty("settings");
		}
	});
});
