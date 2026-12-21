/**
 * The helper a tab runs or ran ([[Agent-Spawned Sessions]] §2 The helper
 * branch): set by the attach signal, cleared when the tab leaves it. b4 §9:
 * a restored marked tab is a detached helper tab, so the ref starts at the
 * session it holds (`restoredHelperId`), and its restore fallback or reset
 * runs the detached rule and clears the mark. Read once, at mount.
 */
import { useRef, type MutableRefObject } from "react";
import { restoredHelperId } from "../resolvers/helper-tab";
import type { SpawnedBy } from "../types/tab";

export function useHelperIdRef(
	spawnedBy: SpawnedBy | null | undefined,
	restoredSessionId: string | null | undefined,
): MutableRefObject<string | null> {
	return useRef<string | null>(restoredHelperId({ spawnedBy, restoredSessionId }));
}
