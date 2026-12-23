/**
 * Kiro Arguments notices (I531): which flags in a Kiro agent's Arguments
 * the last composer pick replaces, and which Kiro V3 ignores. Pure and
 * total.
 *
 * The flags come from the launch parser's own reading of the Arguments
 * (`prepareKiroV3Launch`, passed in by the settings tab because `resolvers/`
 * may not import `acp/`), so the notice can't disagree with the launch.
 *
 * - `--model X` / `--agent X`: a saved pick Y ≠ X is what Agent Console asks
 *   for when a chat starts (V3 `_meta.kiro`, V2 restore after session/new).
 * - `--effort X`: V3 only; Kiro V2 offers no effort option (probe
 *   2026-12-23), so a pick can't replace it there.
 * - `--trust-all-tools`, `--trust-tools`: the V3 launch strips them.
 * - An empty-string pick counts as no pick.
 *
 * Spec: [[I531 fix plan – Kiro Arguments notices]].
 */

export interface KiroArgNoticeInput {
	/** `prepareKiroV3Launch(args)`: the values it read and the flags it strips. */
	launch: {
		sessionMeta: { modeId?: string; modelId?: string; effortLevel?: string };
		stripped: readonly string[];
	};
	/** The engine a new launch of this agent uses (`resolveAgentKiroEngine`). */
	engine: "v2" | "v3";
	/** `savedConfigPicks(settings, id)`. */
	picks: { model?: string; thoughtLevel?: string; mode?: string };
	/** Built-in Kiro, or a custom agent whose command is kiro-cli or whose engine is V3. */
	launchesKiro: boolean;
}

export type KiroArgNotice =
	| {
			kind: "model" | "agent" | "effort";
			flag: "--model" | "--agent" | "--effort";
			value: string;
			pick: string;
			engine: "v2" | "v3";
	  }
	| { kind: "trust"; flag: string; engine: "v3" };

const TRUST_FLAGS = new Set(["--trust-all-tools", "--trust-tools"]);

export function deriveKiroArgNotices(input: KiroArgNoticeInput): KiroArgNotice[] {
	if (!input.launchesKiro) return [];
	const { sessionMeta, stripped } = input.launch;
	const { engine, picks } = input;
	const out: KiroArgNotice[] = [];
	const replaced = (
		kind: "model" | "agent" | "effort",
		flag: "--model" | "--agent" | "--effort",
		value: string | undefined,
		pick: string | undefined,
	) => {
		if (value && pick && pick !== value) out.push({ kind, flag, value, pick, engine });
	};
	replaced("model", "--model", sessionMeta.modelId, picks.model);
	replaced("agent", "--agent", sessionMeta.modeId, picks.mode);
	if (engine === "v3") {
		replaced("effort", "--effort", sessionMeta.effortLevel, picks.thoughtLevel);
		const seen = new Set<string>();
		for (const flag of stripped) {
			if (TRUST_FLAGS.has(flag) && !seen.has(flag)) {
				seen.add(flag);
				out.push({ kind: "trust", flag, engine: "v3" });
			}
		}
	}
	return out;
}
