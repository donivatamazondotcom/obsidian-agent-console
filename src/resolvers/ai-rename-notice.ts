/**
 * I387 — what the tab strip does with a Rename with AI result: apply the
 * title (through `decideAiTitleApply`), show one notice, or say nothing.
 *
 * Silent when the tab was closed while its agent was starting, and when a
 * reset (new chat, agent switch, restart) replaced the wake. Pure and total.
 */

export type AiRenameResultKind =
	| "title"
	| "no-title"
	| "no-content"
	| "unsupported"
	| "start-failed"
	| "agent-stopped"
	| "superseded"
	| "helper-tab"
	| "subagent-tab"
	| "failed";

export type AiRenameNoticeKey =
	| "notices.aiRenameNothingYet"
	| "notices.aiRenameUnsupported"
	| "notices.aiRenameStartFailed"
	| "notices.aiRenameAgentStopped"
	| "notices.aiRenameHelperTab"
	| "notices.aiRenameSubagentTab"
	| "notices.aiRenameFailed";

export type AiRenameNotice =
	| { kind: "apply" }
	| { kind: "silent" }
	| { kind: "notice"; key: AiRenameNoticeKey };

export function decideAiRenameNotice(
	result: AiRenameResultKind,
	tabStillOpen: boolean,
): AiRenameNotice {
	if (!tabStillOpen) return { kind: "silent" };
	switch (result) {
		case "title":
		case "no-title":
			return { kind: "apply" };
		case "superseded":
			return { kind: "silent" };
		case "no-content":
			return { kind: "notice", key: "notices.aiRenameNothingYet" };
		case "unsupported":
			return { kind: "notice", key: "notices.aiRenameUnsupported" };
		case "start-failed":
			return { kind: "notice", key: "notices.aiRenameStartFailed" };
		case "agent-stopped":
			return { kind: "notice", key: "notices.aiRenameAgentStopped" };
		case "helper-tab":
			return { kind: "notice", key: "notices.aiRenameHelperTab" };
		case "subagent-tab":
			return { kind: "notice", key: "notices.aiRenameSubagentTab" };
		case "failed":
			return { kind: "notice", key: "notices.aiRenameFailed" };
	}
}
