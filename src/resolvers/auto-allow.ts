/**
 * Auto-allow (I544 P5 option (a), D8): one global switch, `globalAutoAllow`,
 * for every agent without a Mode menu of its own. Pure and total; no
 * Obsidian or SDK imports.
 *
 * Rules:
 * - The built-in Claude Code, Codex, Gemini CLI and Antigravity agents have a
 *   permission control of their own (their Mode menu), so Auto-allow is
 *   never on for them (I536).
 * - Kiro CLI (V2 and V3, built-in and custom kiro-cli launches), OpenCode and
 *   every custom agent follow the switch while it is strictly `true`.
 * - The switch is mirrored into each agent's `autoAllowPermissions`, which
 *   2.6.0 reads, so a 2.6.0 device on the same synced file (which drops
 *   unknown keys on save) keeps the choice and this build can recompute it
 *   (`globalAutoAllowFromAgentFlags`).
 * - The composer chip and the permission manager read the same function.
 *
 * What it answers is decided per request in `acp/permission-handler.ts`
 * (`autoAllowAnswer`). Specs: [[I544 fix plan]] § P5,
 * [[I536 fix plan – D4 carry-over delta]].
 */
import type { BaseAgentSettings } from "../types/agent";

type Named = Pick<BaseAgentSettings, "id" | "displayName">;
type Offering = Named & { autoAllowPermissions?: boolean };

/** The settings fields this resolver reads. */
export interface AutoAllowSettings {
	globalAutoAllow: boolean;
	claude: Named;
	codex: Named;
	gemini: Named;
	antigravity: Named;
	kiro: Offering;
	opencode: Offering;
	customAgents: readonly Offering[];
}

/** The launch facts the decision needs (an `AgentConfig` fits). */
export interface AutoAllowLaunch {
	id: string;
	kiroEngine?: "v2" | "v3";
}

export function agentHasOwnPermissionMode(
	settings: AutoAllowSettings,
	config: AutoAllowLaunch,
): boolean {
	const own = [settings.claude, settings.codex, settings.gemini, settings.antigravity];
	return own.some((agent) => agent.id === config.id);
}

/** Whether the id is one Auto-allow covers (Kiro, OpenCode or a custom agent). */
function isCovered(settings: AutoAllowSettings, id: string): boolean {
	return (
		settings.kiro.id === id ||
		settings.opencode.id === id ||
		settings.customAgents.some((agent) => agent.id === id)
	);
}

export function isAutoAllowOn(
	settings: AutoAllowSettings,
	config: AutoAllowLaunch | null,
): boolean {
	if (config === null || agentHasOwnPermissionMode(settings, config)) return false;
	return isCovered(settings, config.id) && settings.globalAutoAllow === true;
}

/**
 * The composer chip's state for one tab: shown while Auto-allow answers this
 * tab's requests. It reads the launch the tab's client runs (a joined chat
 * runs its keeper's), the same input the permission manager reads. Until
 * initialize has said what the tab runs (`launchKnown` false: startup, agent
 * switch) it is hidden.
 */
export function deriveAutoAllowChipState(
	settings: AutoAllowSettings,
	input: { launchKnown: boolean; launch: AutoAllowLaunch | null },
): { show: boolean } {
	const launch = input.launchKnown ? input.launch : null;
	return { show: isAutoAllowOn(settings, launch) };
}

/**
 * Item 7: the switch recomputed from the per-agent flags when the file has
 * no `globalAutoAllow` (an upgrade from 2.6.0, or a 2.6.0 device saved last):
 * on when a flag 2.6.0 applied is on (OpenCode, or a custom agent that isn't
 * a Kiro launch). Kiro's own flag and a hidden flag on a Kiro-launch custom
 * agent did nothing in 2.6.0, so they don't count.
 */
export function globalAutoAllowFromAgentFlags(
	settings: AutoAllowSettings,
	isKiroAgent: (id: string) => boolean,
): boolean {
	if (settings.opencode.autoAllowPermissions === true) return true;
	return settings.customAgents.some(
		(agent) => !isKiroAgent(agent.id) && agent.autoAllowPermissions === true,
	);
}

function record(v: unknown): Record<string, unknown> | null {
	return typeof v === "object" && v !== null && !Array.isArray(v)
		? (v as Record<string, unknown>)
		: null;
}

/**
 * D4 delta: carry the 2.5.x global toggle over once per device, to OpenCode
 * and the custom agents that aren't a Kiro launch (`isKiroAgent`, by id over
 * the normalized settings; Kiro has its own control).
 *
 * `alreadyCarried` is this device's marker (vault localStorage, never
 * synced). The marker is set on the first load whatever happens
 * (`markNow`), so a 2.5.x device writing the legacy key back later can't
 * trigger a carry-over here. It carries over only when the loaded file has
 * the legacy key strictly `true` and no Kiro, OpenCode or custom agent
 * already has a per-agent boolean (data a 2.6.0 device wrote is never
 * overwritten).
 */
export function carryOverLegacyAutoAllow<S extends AutoAllowSettings>(
	raw: Record<string, unknown>,
	settings: S,
	alreadyCarried: boolean,
	isKiroAgent: (id: string) => boolean,
): { settings: S; changed: boolean; markNow: boolean } {
	if (alreadyCarried) return { settings, changed: false, markNow: false };
	const unchanged = { settings, changed: false, markNow: true };
	if (raw.autoAllowPermissions !== true) return unchanged;
	const stored = [
		record(raw.kiro),
		record(raw.opencode),
		...(Array.isArray(raw.customAgents) ? raw.customAgents.map(record) : []),
	];
	if (stored.some((agent) => typeof agent?.autoAllowPermissions === "boolean")) {
		return unchanged;
	}
	return {
		settings: {
			...settings,
			opencode: { ...settings.opencode, autoAllowPermissions: true },
			customAgents: settings.customAgents.map((agent) =>
				isKiroAgent(agent.id) ? agent : { ...agent, autoAllowPermissions: true },
			),
		},
		changed: true,
		markNow: true,
	};
}

/**
 * The settings patch that sets the switch and mirrors it into every
 * per-agent flag (the chip's "Show permission requests" and the settings
 * row write through it).
 */
export function autoAllowPatch<S extends AutoAllowSettings>(
	settings: S,
	value: boolean,
): Pick<S, "globalAutoAllow" | "kiro" | "opencode" | "customAgents"> {
	const kiro: S["kiro"] = { ...settings.kiro, autoAllowPermissions: value };
	const opencode: S["opencode"] = { ...settings.opencode, autoAllowPermissions: value };
	const customAgents = settings.customAgents.map((agent) => ({
		...agent,
		autoAllowPermissions: value,
	})) as S["customAgents"];
	return { globalAutoAllow: value, kiro, opencode, customAgents };
}
