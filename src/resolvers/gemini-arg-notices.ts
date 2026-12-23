/**
 * Gemini Arguments notice (I538): Gemini's `session/new` returns `modes`
 * and no `configOptions`, so `restoreLegacyConfig` switches a new chat to
 * the saved Mode pick (`lastUsedModes`) whenever it differs from the mode
 * Gemini started in. The `--yolo` / `--approval-mode` flags only set that
 * starting mode. Pure and total; display only.
 *
 * - Flag mode: `--yolo` / `-y` → yolo; `--approval-mode X` or
 *   `--approval-mode=X` → X (auto_edit → autoEdit).
 * - Mixes Gemini refuses to start with (probe 2026-12-23, Gemini 0.74.1):
 *   `--yolo` together with `--approval-mode`, `--approval-mode` given twice,
 *   an unknown or missing value. No notice: Gemini's own error says why.
 * - A pick outside Gemini's four modes, or an empty pick, counts as no pick
 *   (the restore skips modes Gemini doesn't offer).
 * - No flag: only a pick that removes asks (YOLO, Auto Edit) gets a notice.
 *
 * Spec: [[I538 fix plan – Gemini Arguments notice]].
 */

export type GeminiMode = "default" | "autoEdit" | "yolo" | "plan";

export type GeminiArgNotice =
	| { kind: "replaced"; flag: string; pick: GeminiMode; relaxes: boolean }
	| { kind: "pickOnly"; pick: "yolo" | "autoEdit" };

const MODES: ReadonlySet<string> = new Set(["default", "autoEdit", "yolo", "plan"]);
const FLAG_VALUES: Record<string, GeminiMode> = {
	default: "default",
	auto_edit: "autoEdit",
	yolo: "yolo",
	plan: "plan",
};

const relaxing = (mode: GeminiMode): mode is "yolo" | "autoEdit" =>
	mode === "yolo" || mode === "autoEdit";

type FlagRead = { flag: string; mode: GeminiMode } | "none" | "invalid";

function readModeFlag(args: readonly string[]): FlagRead {
	let yolo: string | undefined;
	const approval: { flag: string; value: string | undefined }[] = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "--yolo" || arg === "-y") {
			yolo ??= arg;
		} else if (arg === "--approval-mode") {
			const value = args[i + 1];
			approval.push({ flag: value === undefined ? arg : `${arg} ${value}`, value });
			i++;
		} else if (arg.startsWith("--approval-mode=")) {
			approval.push({ flag: arg, value: arg.slice("--approval-mode=".length) });
		}
	}
	if (yolo && approval.length > 0) return "invalid";
	if (approval.length > 1) return "invalid";
	if (approval.length === 1) {
		const { flag, value } = approval[0];
		const mode = value === undefined ? undefined : FLAG_VALUES[value];
		return mode ? { flag, mode } : "invalid";
	}
	return yolo ? { flag: yolo, mode: "yolo" } : "none";
}

export function deriveGeminiArgNotices(input: {
	args: readonly string[];
	pick: string | undefined;
}): GeminiArgNotice[] {
	const pick = input.pick && MODES.has(input.pick) ? (input.pick as GeminiMode) : undefined;
	if (!pick) return [];
	const flag = readModeFlag(input.args);
	if (flag === "invalid") return [];
	if (flag === "none") return relaxing(pick) ? [{ kind: "pickOnly", pick }] : [];
	if (flag.mode === pick) return [];
	return [{ kind: "replaced", flag: flag.flag, pick, relaxes: relaxing(pick) }];
}
