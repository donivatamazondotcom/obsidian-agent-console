/**
 * I387 — how a Rename with AI click starts: ask now, wake the tab first, or
 * report why it can't run. One decision, read before and again after a wake.
 *
 * No lifecycle input on purpose: the click handler is registered from an
 * effect and can't see fresh React state, so lifecycle branching lives in the
 * lazy owner (`useLazySession.wakeNow`), which reads its own refs. Every input
 * here is a synchronous read (AcpClient, the lazy owner's refs, the local
 * transcript, the settings snapshot).
 *
 * `connected` does not require a bound main session: the side title request
 * needs only a connection and opens its own session (`requestSideTitle`).
 *
 * Pure and total.
 */

export type AiRenameStart =
	| { kind: "no-content" }
	| { kind: "unsupported" }
	| { kind: "request" }
	| { kind: "wake" };

export interface AiRenameStartInput {
	/** The local transcript yields a title excerpt. */
	hasContent: boolean;
	/** See `resolveClosesSessions`; null = unknown launch. */
	closesSessions: boolean | null;
	/** Agent process initialized and no acquisition in flight or pending. */
	connected: boolean;
}

export function decideAiRenameStart(input: AiRenameStartInput): AiRenameStart {
	// Never start an agent just to say "send a message first".
	if (!input.hasContent) return { kind: "no-content" };
	// Known to leak a side session (I210): refuse without waking.
	if (input.closesSessions === false) return { kind: "unsupported" };
	if (input.connected) {
		// A live client always has its initialize result, so null can't happen
		// here in practice. Never open a side session on a guess. (The menu
		// affordance treats null as enabled on purpose: an asleep tab whose
		// launch is unknown must stay clickable.)
		return input.closesSessions === true
			? { kind: "request" }
			: { kind: "unsupported" };
	}
	return { kind: "wake" };
}
