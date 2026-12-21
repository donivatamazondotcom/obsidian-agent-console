/**
 * b4 — the reload wrapper's entry in a helper tab
 * ([[Agent-Spawned Sessions – b4 delta, helper tab mark across restart]]
 * T18 hard reload, Decision 27).
 *
 * `runReloadWithQueue` is ChatPanel's `handleReloadWithQueue` body: every
 * hard-reload trigger (Shift-click ↻, the command, the MCP modal's Restart
 * session) runs it. In a detached helper tab a hard reload opens a new tab
 * through the real `openInNewTabIfHelperTab` and returns before the §7
 * confirm and the queue's `respawn`. An attached tab keeps b3's refusal and
 * re-adopt. Seam: the exported runner with its ports faked at the ChatPanel
 * boundary (R2, R4; no test mounts ChatPanel, I404). Assertions are on what
 * reached the ports: the new-tab request, the queue and the confirm (R3).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import {
	openInNewTabIfHelperTab,
	runReloadWithQueue,
	type ReloadWithQueuePorts,
} from "../ChatPanel";

function ports(state: {
	attached: boolean;
	spawnedBy: boolean;
	workingHelpers?: number;
	messages?: number;
}) {
	const onOpenNewChat = vi.fn();
	const p: ReloadWithQueuePorts & { onOpenNewChat: typeof onOpenNewChat } = {
		onOpenNewChat,
		isAttached: vi.fn(() => state.attached),
		isHelperTab: vi.fn(() => state.spawnedBy),
		refuseHardReload: vi.fn(),
		openNewTab: vi.fn(() =>
			openInNewTabIfHelperTab("hardReload", {
				isAttachedAsHelper: () => state.attached && state.spawnedBy,
				hasSpawnedBy: () => state.spawnedBy,
				openNewChat: () => onOpenNewChat({ agentId: "kiro-cli" }),
			}),
		),
		countWorkingHelpers: vi.fn(() => state.workingHelpers ?? 0),
		messageCount: vi.fn(() => state.messages ?? 0),
		confirm: vi.fn(async () => "confirm" as const),
		dispatchQueue: vi.fn(),
		reload: vi.fn(async () => {}),
	};
	return p;
}

describe("runReloadWithQueue in a detached helper tab (Decision 27)", () => {
	it("a hard reload opens a new tab on the tab's agent and touches nothing else", async () => {
		const p = ports({ attached: false, spawnedBy: true, workingHelpers: 2, messages: 5 });
		await runReloadWithQueue(true, p);
		expect(p.onOpenNewChat).toHaveBeenCalledTimes(1);
		expect(p.onOpenNewChat).toHaveBeenCalledWith({ agentId: "kiro-cli" });
		expect(p.dispatchQueue).not.toHaveBeenCalled();
		expect(p.confirm).not.toHaveBeenCalled();
		expect(p.reload).not.toHaveBeenCalled();
		expect(p.refuseHardReload).not.toHaveBeenCalled();
	});

	it("a soft reload runs today's path: resume, then the reload", async () => {
		const p = ports({ attached: false, spawnedBy: true });
		await runReloadWithQueue(false, p);
		expect(p.onOpenNewChat).not.toHaveBeenCalled();
		expect(p.dispatchQueue).toHaveBeenCalledWith({ type: "resume", canResume: true });
		expect(p.reload).toHaveBeenCalledWith(false, undefined);
	});
});

describe("runReloadWithQueue in an attached tab (b3, unchanged)", () => {
	it("a hard reload is refused before the queue or a confirm", async () => {
		const p = ports({ attached: true, spawnedBy: true, workingHelpers: 1 });
		await runReloadWithQueue(true, p);
		expect(p.refuseHardReload).toHaveBeenCalledTimes(1);
		expect(p.onOpenNewChat).not.toHaveBeenCalled();
		expect(p.dispatchQueue).not.toHaveBeenCalled();
		expect(p.confirm).not.toHaveBeenCalled();
		expect(p.reload).not.toHaveBeenCalled();
	});

	it("a soft reload re-adopts: the reload with no queue resume and no confirm, also with working helpers", async () => {
		const p = ports({ attached: true, spawnedBy: true, workingHelpers: 3 });
		await runReloadWithQueue(false, p);
		expect(p.reload).toHaveBeenCalledWith(false);
		expect(p.dispatchQueue).not.toHaveBeenCalled();
		expect(p.confirm).not.toHaveBeenCalled();
	});
});

describe("runReloadWithQueue in an ordinary tab (unchanged)", () => {
	it("a hard reload respawns the queue and reloads", async () => {
		const p = ports({ attached: false, spawnedBy: false });
		await runReloadWithQueue(true, p);
		expect(p.onOpenNewChat).not.toHaveBeenCalled();
		expect(p.dispatchQueue).toHaveBeenCalledWith({ type: "respawn" });
		expect(p.reload).toHaveBeenCalledWith(true, undefined);
	});

	it("with working helpers, the confirm comes first; a cancel changes nothing", async () => {
		const p = ports({ attached: false, spawnedBy: false, workingHelpers: 1, messages: 2 });
		(p.confirm as ReturnType<typeof vi.fn>).mockResolvedValueOnce("cancel");
		await runReloadWithQueue(true, p);
		expect(p.confirm).toHaveBeenCalledTimes(1);
		expect(p.dispatchQueue).not.toHaveBeenCalled();
		expect(p.reload).not.toHaveBeenCalled();
	});

	it("with working helpers, a confirmed hard reload passes confirmed", async () => {
		const p = ports({ attached: false, spawnedBy: false, workingHelpers: 1, messages: 2 });
		await runReloadWithQueue(true, p);
		expect(p.dispatchQueue).toHaveBeenCalledWith({ type: "respawn" });
		expect(p.reload).toHaveBeenCalledWith(true, { confirmed: true });
	});
});
