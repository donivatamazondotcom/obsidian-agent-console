/**
 * I387 — whether the launch a Rename with AI would use can close a side
 * session (`session/close`), read without starting anything.
 *
 * A running process answers for itself (its `initialize` result, written
 * synchronously when it initialized). With no process up, the launch-keyed
 * capability cache (I260/I270) answers for the launch a connect would make,
 * so an asleep Kiro V2 tab is known to be unsupported even after an Obsidian
 * restart. `null` means unknown: this launch never initialized.
 *
 * Pure. The caller computes `nextLaunchKey` (`resolveAgentLaunchKey` lives in
 * `services/`), as `historyLaunchKey` takes it.
 */
import type { AgentCapabilities } from "../types/session";

export interface ClosesSessionsInput {
	/** The running process's capabilities, or null when no process is up. */
	initCaps: Pick<AgentCapabilities, "closesSessions"> | null;
	/** `settings.agentCapabilityCache`, read at call time. */
	launchCache: Readonly<
		Record<string, { capabilities: Pick<AgentCapabilities, "closesSessions"> }>
	>;
	/** Key of the launch a connect would make, or null when unknown. */
	nextLaunchKey: string | null;
}

export function resolveClosesSessions(
	input: ClosesSessionsInput,
): boolean | null {
	if (input.initCaps) return input.initCaps.closesSessions;
	if (input.nextLaunchKey === null) return null;
	const cached = input.launchCache[input.nextLaunchKey];
	return cached ? cached.capabilities.closesSessions : null;
}
