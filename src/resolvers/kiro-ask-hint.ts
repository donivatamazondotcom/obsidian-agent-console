/**
 * I544 P3: the tab facts a Kiro approval card needs to say why Kiro asks
 * (pure, total). The chat panel memoizes the result and provides it through
 * `KiroAskHintContext`.
 */
/** Kiro's bundled default agent's mode ids: it can't be edited (I544). */
export const KIRO_DEFAULT_MODE_IDS: ReadonlySet<string> = new Set(["kiro_default", "vibe"]);

export interface KiroAskHintTab {
	/** The tab launched kiro-cli (V2 or V3), from the session's launch engine. */
	isKiro: boolean;
	/** The tab runs Kiro's bundled default agent, which can't be edited. */
	onDefaultAgent: boolean;
	/** I544 P5: Auto-allow answers this tab's requests (the chip's state). */
	autoAllowOn: boolean;
}

export function deriveKiroAskHintTab(input: {
	kiroEngine?: "v2" | "v3";
	modeId?: string | null;
	autoAllowOn?: boolean;
}): KiroAskHintTab {
	return {
		isKiro: input.kiroEngine !== undefined,
		onDefaultAgent: input.modeId != null && KIRO_DEFAULT_MODE_IDS.has(input.modeId),
		autoAllowOn: input.autoAllowOn === true,
	};
}
