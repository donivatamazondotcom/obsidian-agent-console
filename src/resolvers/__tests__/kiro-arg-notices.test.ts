/**
 * I531: the notice under Kiro's Arguments names each flag that the last
 * composer pick replaces, and each flag Kiro V3 ignores. It reads the flags
 * from the launch parser (`prepareKiroV3Launch`), never a second one.
 *
 * Spec: [[I531 fix plan – Kiro Arguments notices]] (T1–T4, T6, T8–T11, T14).
 */
import { describe, expect, it } from "vitest";

import { kiroV3SessionMeta, prepareKiroV3Launch } from "../../acp/kiro-v3";
import { deriveKiroArgNotices, type KiroArgNoticeInput } from "../kiro-arg-notices";

function input(
	args: string[],
	over: Partial<Omit<KiroArgNoticeInput, "launch">> = {},
): KiroArgNoticeInput {
	return {
		launch: prepareKiroV3Launch(args),
		engine: "v3",
		picks: {},
		launchesKiro: true,
		...over,
	};
}

describe("deriveKiroArgNotices", () => {
	it("T1: --model with a different model pick names the pick", () => {
		expect(deriveKiroArgNotices(input(["acp", "--model", "m1"], { picks: { model: "m2" } }))).toEqual([
			{ kind: "model", flag: "--model", value: "m1", pick: "m2", engine: "v3" },
		]);
	});

	it("T2: no pick, the same pick, or an empty pick → no notice", () => {
		for (const model of [undefined, "m1", ""]) {
			expect(deriveKiroArgNotices(input(["acp", "--model", "m1"], { picks: { model } }))).toEqual([]);
		}
	});

	it("T3: --agent=x inline with a mode pick → mode notice", () => {
		expect(deriveKiroArgNotices(input(["acp", "--agent=x"], { picks: { mode: "planner" } }))).toEqual([
			{ kind: "agent", flag: "--agent", value: "x", pick: "planner", engine: "v3" },
		]);
	});

	it("T4: --trust-all-tools on V3 → trust notice; on V2 → none", () => {
		expect(deriveKiroArgNotices(input(["acp", "--trust-all-tools"]))).toEqual([
			{ kind: "trust", flag: "--trust-all-tools", engine: "v3" },
		]);
		expect(deriveKiroArgNotices(input(["acp", "--trust-all-tools"], { engine: "v2" }))).toEqual([]);
	});

	it("T6: --effort with an effort pick on V2 → no notice (V2 offers no effort option, probe 2026-12-23)", () => {
		expect(
			deriveKiroArgNotices(input(["acp", "--effort", "high"], { engine: "v2", picks: { thoughtLevel: "low" } })),
		).toEqual([]);
		expect(
			deriveKiroArgNotices(input(["acp", "--effort", "high"], { picks: { thoughtLevel: "low" } })),
		).toEqual([{ kind: "effort", flag: "--effort", value: "high", pick: "low", engine: "v3" }]);
	});

	it("T8: parity with what the launch asks for: the notice's value is what kiroV3SessionMeta sends", () => {
		const args = ["acp", "--model", "m1", "--effort", "high"];
		const picks = { model: "m2", thoughtLevel: "low" };
		const sent = kiroV3SessionMeta(
			{ id: "kiro-cli", displayName: "Kiro", command: "kiro-cli", args, workingDirectory: "/v", kiroEngine: "v3" },
			{ modelId: picks.model, effortLevel: picks.thoughtLevel },
		)._meta?.kiro;
		const notices = deriveKiroArgNotices(input(args, { picks }));
		const pickOf = (kind: "model" | "effort") => {
			const n = notices.find((x) => x.kind === kind);
			return n && n.kind !== "trust" ? n.pick : undefined;
		};
		expect(pickOf("model")).toBe(sent?.modelId);
		expect(pickOf("effort")).toBe(sent?.effortLevel);
		// Equal pick and flag: what is sent is the flag's value, and no notice.
		expect(deriveKiroArgNotices(input(args, { picks: { model: "m1", thoughtLevel: "high" } }))).toEqual([]);
	});

	it("T9: --agent with a saved mode on V2 → mode notice", () => {
		expect(deriveKiroArgNotices(input(["acp", "--agent", "x"], { engine: "v2", picks: { mode: "y" } }))).toEqual([
			{ kind: "agent", flag: "--agent", value: "x", pick: "y", engine: "v2" },
		]);
	});

	it("T10: inline --model=X with pick X → none; --agent acp is the flag's value; --trust-tools fs_read doesn't swallow the next flag", () => {
		expect(deriveKiroArgNotices(input(["acp", "--model=X"], { picks: { model: "X" } }))).toEqual([]);
		expect(deriveKiroArgNotices(input(["--agent", "acp"], { picks: { mode: "y" } }))).toEqual([
			{ kind: "agent", flag: "--agent", value: "acp", pick: "y", engine: "v3" },
		]);
		expect(
			deriveKiroArgNotices(input(["acp", "--trust-tools", "fs_read", "--model", "m1"], { picks: { model: "m2" } })),
		).toEqual([
			{ kind: "model", flag: "--model", value: "m1", pick: "m2", engine: "v3" },
			{ kind: "trust", flag: "--trust-tools", engine: "v3" },
		]);
	});

	it("T11: an agent that doesn't launch kiro-cli gets nothing", () => {
		expect(
			deriveKiroArgNotices(input(["acp", "--model", "m1", "--trust-all-tools"], { launchesKiro: false, picks: { model: "m2" } })),
		).toEqual([]);
	});

	it("T14: the engine travels with each notice, so V2 and V3 get their own text", () => {
		const [v3] = deriveKiroArgNotices(input(["acp", "--model", "m1"], { picks: { model: "m2" } }));
		const [v2] = deriveKiroArgNotices(input(["acp", "--model", "m1"], { engine: "v2", picks: { model: "m2" } }));
		expect(v3.engine).toBe("v3");
		expect(v2.engine).toBe("v2");
	});
});
