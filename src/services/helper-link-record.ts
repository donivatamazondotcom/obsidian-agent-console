/**
 * [[Agent-Spawned Sessions – b3 delta-3, earlier helpers after a restart]]
 * §12 Counting links: the one write a `linked` event makes to the helper's
 * saved record, on either branch of ChatView's link handler. A link with no
 * tab holding the helper creates or updates its record (`recordHelperLink`,
 * b3 §1); a link that attached a tab in place only counts the link
 * (`noteHelperLinked`), so `helperLinks` rises on every link the view sees.
 */
import type { SessionStore } from "./session-store";

export type HelperLinkRecordWrite =
	| {
			kind: "attach-in-place";
			helperId: string;
			parentSessionId: string;
	  }
	| {
			kind: "no-holder";
			helperId: string;
			parentSessionId: string;
			agentId: string;
			cwd: string;
			title: string;
	  };

/**
 * The write for the link plan ChatView chose: an attach in place counts the
 * link; any other plan (no tab holds the helper) records it.
 */
export function helperLinkRecordWrite(
	planKind: "attach-in-place" | "record",
	link: {
		helperId: string;
		parentSessionId: string;
		agentId: string;
		cwd: string;
		title: string;
	},
): HelperLinkRecordWrite {
	if (planKind === "attach-in-place") {
		return {
			kind: "attach-in-place",
			helperId: link.helperId,
			parentSessionId: link.parentSessionId,
		};
	}
	return { kind: "no-holder", ...link };
}

export function writeHelperLinkRecord(
	store: Pick<SessionStore, "recordHelperLink" | "noteHelperLinked">,
	write: HelperLinkRecordWrite,
): Promise<void> {
	if (write.kind === "attach-in-place") {
		return store.noteHelperLinked(write.helperId, write.parentSessionId);
	}
	return store
		.recordHelperLink({
			sessionId: write.helperId,
			parentSessionId: write.parentSessionId,
			agentId: write.agentId,
			cwd: write.cwd,
			title: write.title,
		})
		.then(() => undefined);
}
