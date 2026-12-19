/**
 * I478: what a tab does when its own agent process ended on its own
 * ([[I478 fix plan – slice 1 spec]] §3).
 *
 * - `retiredDetach`: the tab closed or the plugin is unloading. The lazy
 *   owner detaches; no row, no save.
 * - `ignore`: an acquisition (or adopt) is in flight. Its own failure path
 *   decides (transport fallback, or Retry send), as before I478.
 * - `detach`: end the turn, keep the session id, write the row; the next
 *   message reconnects.
 */
export type OwnExitStep = "retiredDetach" | "ignore" | "detach";

export function decideOwnExitStep(input: {
	retired: boolean;
	acquiring: boolean;
}): OwnExitStep {
	if (input.retired) return "retiredDetach";
	if (input.acquiring) return "ignore";
	return "detach";
}
