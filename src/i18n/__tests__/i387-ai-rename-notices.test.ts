/**
 * I387 — the "still starting, try again" notice is gone (it was the
 * user-reported dead end), and the two new outcomes say what happened.
 */
import { describe, it, expect } from "vitest";
import { en } from "../en";

describe("I387 Rename with AI notices", () => {
	it("no longer has the 'still starting' notice", () => {
		expect(Object.keys(en)).not.toContain("notices.aiRenameNotReady");
	});

	it("says a failed wake didn't rename the tab, and that a stopped agent needs a reload", () => {
		expect(en["notices.aiRenameStartFailed"]).toBe(
			"[Agent Console] Couldn't connect to the agent, so the tab wasn't renamed.",
		);
		expect(en["notices.aiRenameAgentStopped"]).toBe(
			"[Agent Console] The agent stopped. Reload the chat to start it again, then rename.",
		);
	});
});
