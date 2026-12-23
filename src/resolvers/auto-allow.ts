/**
 * Auto-allow per agent (I536): which agents Agent Console answers
 * permission requests for, and the one-time carry-over of the old global
 * toggle (D4 delta). Pure and total; no Obsidian or SDK imports.
 *
 * Rules:
 * - Claude Code, Codex, Gemini CLI and Antigravity have a permission control
 *   of their own (their Mode menu), so Auto-allow is never on for them.
 * - So has every Kiro launch (a launch config with `kiroEngine` set: built-in
 *   Kiro, and custom agents that launch kiro-cli): its agent config
 *   (`allowedTools`, `toolsSettings`) skips the asks on V2 and V3, and Always
 *   allow remembers a choice (probe 2026-12-23).
 * - OpenCode and other custom agents have none Agent Console can see:
 *   Auto-allow is on when that agent's own `autoAllowPermissions` is strictly
 *   `true`.
 * - The composer chip and the permission manager read the same function.
 *
 * Specs: [[I536 fix plan – Auto-allow per agent]],
 * [[I536 fix plan – D4 carry-over delta]].
 */
import type { BaseAgentSettings } from "../types/agent";

type Named = Pick<BaseAgentSettings, "id" | "displayName">;
type Offering = Named & { autoAllowPermissions?: boolean };

/** The settings fields this resolver reads. */
export interface AutoAllowSettings {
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
	if (config.kiroEngine !== undefined) return true;
	const own = [settings.claude, settings.codex, settings.gemini, settings.antigravity];
	return own.some((agent) => agent.id === config.id);
}

/** The settings object that holds this agent's Auto-allow flag, if any. */
function offeringFor(settings: AutoAllowSettings, id: string): Offering | undefined {
	if (settings.opencode.id === id) return settings.opencode;
	return settings.customAgents.find((agent) => agent.id === id);
}

export function isAutoAllowOn(
	settings: AutoAllowSettings,
	config: AutoAllowLaunch | null,
): boolean {
	if (config === null || agentHasOwnPermissionMode(settings, config)) return false;
	return offeringFor(settings, config.id)?.autoAllowPermissions === true;
}

/**
 * The composer chip's state for one tab (I536): shown while Auto-allow
 * answers this tab's requests, and the agent its menu turns off. It reads
 * the launch the tab's client runs (a joined chat runs its keeper's), the
 * same input the permission manager reads. Until initialize has said what
 * the tab runs (`launchKnown` false: startup, agent switch) it is hidden.
 */
export function deriveAutoAllowChipState(
	settings: AutoAllowSettings,
	input: { launchKnown: boolean; launch: AutoAllowLaunch | null },
): { show: boolean; agentId: string | null } {
	const launch = input.launchKnown ? input.launch : null;
	return deriveAutoAllowChip(settings, launch)
		? { show: true, agentId: launch?.id ?? null }
		: { show: false, agentId: null };
}

/** Whether the composer shows the Auto-allow chip (show while on). */
export function deriveAutoAllowChip(
	settings: AutoAllowSettings,
	config: AutoAllowLaunch | null,
): boolean {
	return isAutoAllowOn(settings, config);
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

/** Custom agents the carry-over Notice names before "and N more". */
const NAMED_CUSTOM_AGENTS = 3;

/** The agents a carry-over turned on, as the Notice lists them. */
export function carriedOverAgents(
	settings: AutoAllowSettings,
	isKiroAgent: (id: string) => boolean,
): {
	names: string[];
	more: number;
} {
	const custom = settings.customAgents
		.filter((agent) => !isKiroAgent(agent.id))
		.map((agent) => agent.displayName);
	return {
		names: [
			settings.opencode.displayName,
			...custom.slice(0, NAMED_CUSTOM_AGENTS),
		],
		more: Math.max(0, custom.length - NAMED_CUSTOM_AGENTS),
	};
}

/**
 * The settings patch that sets one agent's Auto-allow (the composer chip's
 * "Show permission requests" writes `false`). Null for an agent that has no
 * Auto-allow (own permission mode, or an unknown id).
 */
export function autoAllowPatch<S extends AutoAllowSettings>(
	settings: S,
	agentId: string,
	value: boolean,
): Partial<Pick<S, "opencode" | "customAgents">> | null {
	if (settings.opencode.id === agentId) {
		const opencode: S["opencode"] = { ...settings.opencode, autoAllowPermissions: value };
		return { opencode };
	}
	if (!settings.customAgents.some((agent) => agent.id === agentId)) return null;
	const customAgents = settings.customAgents.map((agent) =>
		agent.id === agentId ? { ...agent, autoAllowPermissions: value } : agent,
	) as S["customAgents"];
	return { customAgents };
}
