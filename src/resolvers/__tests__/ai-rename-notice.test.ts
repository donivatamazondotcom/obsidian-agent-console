/**
 * I387 — `decideAiRenameNotice`, full truth table (8 result kinds × tab
 * open / closed). Expected values are literals.
 */
import { describe, it, expect } from "vitest";
import {
	decideAiRenameNotice,
	type AiRenameNotice,
	type AiRenameResultKind,
} from "../ai-rename-notice";

const open: Array<[AiRenameResultKind, AiRenameNotice]> = [
	["title", { kind: "apply" }],
	["no-title", { kind: "apply" }],
	["superseded", { kind: "silent" }],
	["no-content", { kind: "notice", key: "notices.aiRenameNothingYet" }],
	["unsupported", { kind: "notice", key: "notices.aiRenameUnsupported" }],
	["start-failed", { kind: "notice", key: "notices.aiRenameStartFailed" }],
	["agent-stopped", { kind: "notice", key: "notices.aiRenameAgentStopped" }],
	["failed", { kind: "notice", key: "notices.aiRenameFailed" }],
];

describe("decideAiRenameNotice", () => {
	it.each(open)("tab open: %s", (result, expected) => {
		expect(decideAiRenameNotice(result, true)).toEqual(expected);
	});

	it.each(open.map(([r]) => r))(
		"tab closed during the wake: %s is silent",
		(result) => {
			expect(decideAiRenameNotice(result, false)).toEqual({ kind: "silent" });
		},
	);
});

describe("decideAiRenameNotice: a helper tab ([[Agent-Spawned Sessions]] §2)", () => {
	it("shows the helper-tab notice", () => {
		expect(decideAiRenameNotice("helper-tab", true)).toEqual({
			kind: "notice",
			key: "notices.aiRenameHelperTab",
		});
	});

	it("stays silent when the tab closed", () => {
		expect(decideAiRenameNotice("helper-tab", false)).toEqual({ kind: "silent" });
	});

	it("[[Claude Code sub-agent tabs]] R25: a sub-agent tab gets its own notice", () => {
		expect(decideAiRenameNotice("subagent-tab", true)).toEqual({
			kind: "notice",
			key: "notices.aiRenameSubagentTab",
		});
	});
});
