/**
 * Which pickers the composer shows (pure, total).
 *
 * The composer toolbar and the chat header must agree on this: the header
 * leaves out the agent and the model when the composer already shows them.
 * So the decision lives here once, and both read it.
 *
 * Rules (unchanged from the toolbar's inline logic, pinned by
 * `composer-pickers-characterization.test.tsx`):
 * - When the agent sends config options, they supersede the legacy mode and
 *   model selectors entirely, per the ACP config-options spec. Each option
 *   with more than one choice (flattened across groups) shows. The legacy
 *   selectors stay hidden even when no config option has a second choice.
 * - Otherwise, a legacy selector shows when its list has more than one entry
 *   and the composer has a change handler for it.
 * - An option in `HIDDEN_WHEN_OFF_CONFIG_OPTION_IDS` shows only while the
 *   session reports it on, so the user can turn it off (I479 § 3).
 * - An option that isn't the agent's mode, model or effort names itself in
 *   its menu header and tooltip (`configOptionHeading`, I479 § 2b); its chip
 *   still shows the current value.
 *
 * `matchesOptionKind` is the one place that decides whether a config option is
 * the agent's mode, model or effort (by id or by category). Every reader of
 * those options goes through it (header-agent, session-modes).
 *
 * Spec: [[Session Title in the Chat Header]] § Resolver 1.
 */
import {
	flattenConfigSelectOptions,
	type SessionConfigOption,
	type SessionModelState,
	type SessionModeState,
} from "../types/session";

export type OptionKind = "mode" | "model" | "thought_level";

export type ComposerPickers =
	| {
			source: "config";
			/** Options that render, in render order. Can be empty. */
			shown: SessionConfigOption[];
			/** A shown option is the agent's mode. */
			mode: boolean;
			/** A shown option is the agent's model. */
			model: boolean;
	  }
	/** At least one of `mode` / `model` is true; otherwise the result is `none`. */
	| { source: "legacy"; mode: boolean; model: boolean }
	| { source: "none" };

export interface ComposerPickersInput {
	configOptions?: SessionConfigOption[] | null;
	modes?: SessionModeState | null;
	models?: SessionModelState | null;
	/** The composer has a mode change handler. */
	canChangeMode: boolean;
	/** The composer has a model change handler. */
	canChangeModel: boolean;
}

/**
 * Config options shown only while on (I479 § 3): Kiro V3's Cloud sessions,
 * whose helpers run in a cloud sandbox the Helpers list and tab model don't
 * support yet.
 */
export const HIDDEN_WHEN_OFF_CONFIG_OPTION_IDS: ReadonlySet<string> = new Set([
	"sessionToolsCloud",
]);

/**
 * The name a config option's menu header and tooltip show (I479 § 2b): the
 * option's own name for options that aren't the agent's mode, model or
 * effort, whose chip shows only a value such as "On". Null for those three,
 * which keep today's header and tooltip.
 */
export function configOptionHeading(
	option: Pick<SessionConfigOption, "id" | "category" | "name">,
): string | null {
	if (
		matchesOptionKind(option, "mode") ||
		matchesOptionKind(option, "model") ||
		matchesOptionKind(option, "thought_level")
	) {
		return null;
	}
	return option.name;
}

export function matchesOptionKind(
	option: Pick<SessionConfigOption, "id" | "category">,
	kind: OptionKind,
): boolean {
	return option.id === kind || option.category === kind;
}

export function deriveComposerPickers(
	input: ComposerPickersInput,
): ComposerPickers {
	const configOptions = input.configOptions;
	if (configOptions && configOptions.length > 0) {
		const shown = configOptions.filter(
			(o) =>
				flattenConfigSelectOptions(o.options).length > 1 &&
				!(HIDDEN_WHEN_OFF_CONFIG_OPTION_IDS.has(o.id) && o.currentValue !== "on"),
		);
		return {
			source: "config",
			shown,
			mode: shown.some((o) => matchesOptionKind(o, "mode")),
			model: shown.some((o) => matchesOptionKind(o, "model")),
		};
	}
	const mode =
		input.canChangeMode && (input.modes?.availableModes.length ?? 0) > 1;
	const model =
		input.canChangeModel && (input.models?.availableModels.length ?? 0) > 1;
	return mode || model
		? { source: "legacy", mode, model }
		: { source: "none" };
}
