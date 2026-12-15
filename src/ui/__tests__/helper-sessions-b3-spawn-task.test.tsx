/**
 * Agent-Spawned Sessions b3, commit 11: the spawn approval row (§6 Spawn
 * approval row). A `create_session` request row shows the helper's task
 * under "Start a helper session with this task:", with its agent or model
 * when present. Renders the real ToolCallBlock (R2); asserts the text the
 * user sees (R3).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import * as React from "react";

vi.mock("obsidian", () => ({
	FileSystemAdapter: class {},
	Platform: { isMacOS: true, isWin: false, isLinux: false },
	setIcon: () => {},
	setTooltip: () => {},
	Notice: class {},
}));

import { ToolCallBlock } from "../ToolCallBlock";
import type { MessageContent } from "../../types/chat";
import type AgentClientPlugin from "../../plugin";

type ToolCall = Extract<MessageContent, { type: "tool_call" }>;

const plugin = {
	app: { vault: { adapter: {} } },
	settings: { displaySettings: { showEmojis: true } },
	mcpAuthManager: { getPending: () => [], onChange: () => () => {} },
} as unknown as AgentClientPlugin;

afterEach(cleanup);

function ask(spawnTask?: ToolCall["spawnTask"]): ToolCall {
	return {
		type: "tool_call",
		toolCallId: "c1",
		title: "Create Session",
		status: "pending",
		kind: "other",
		...(spawnTask ? { spawnTask } : {}),
		permissionRequest: {
			requestId: "r1",
			options: [
				{ optionId: "accept", name: "Allow", kind: "allow_once" },
				{ optionId: "reject", name: "Deny", kind: "reject_once" },
			],
			isActive: true,
		},
	};
}

describe("spawn approval row", () => {
	it("shows the task under its heading", () => {
		const { container } = render(<ToolCallBlock content={ask({ prompt: "Lint the docs folder" })} plugin={plugin} onApprovePermission={vi.fn()} />);
		const block = container.querySelector(".agent-client-tool-call-spawn-task");
		expect(block?.textContent).toContain("Start a helper session with this task:");
		expect(block?.querySelector(".agent-client-tool-call-spawn-task-text")?.textContent).toBe("Lint the docs folder");
		expect(block?.querySelector(".agent-client-tool-call-spawn-task-meta")).toBeNull();
	});

	it("adds the agent and model when present", () => {
		const { container } = render(
			<ToolCallBlock
				content={ask({ prompt: "Lint", agent: "reviewer", model: "claude-x" })}
				plugin={plugin}
				onApprovePermission={vi.fn()}
			/>,
		);
		expect(container.querySelector(".agent-client-tool-call-spawn-task-meta")?.textContent).toBe(
			"Agent: reviewer · Model: claude-x",
		);
	});

	it("an approval with no task shows no task block", () => {
		const { container } = render(<ToolCallBlock content={ask()} plugin={plugin} onApprovePermission={vi.fn()} />);
		expect(container.querySelector(".agent-client-tool-call-spawn-task")).toBeNull();
	});
});
