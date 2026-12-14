/**
 * [[Agent-Spawned Sessions]] b2 step 4d, §2 Fork (T11b): in the history
 * modal opened from an attached helper tab, the fork action on the
 * helper's own row is shown disabled with the tooltip; other rows are
 * unchanged.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import { App } from "obsidian";
import { SessionHistoryContent } from "../SessionHistoryModal";
import type { SessionInfo } from "../../types/session";

const CAPS = {
	listsSessions: false,
	restoresViaLoad: true,
	restoresViaResume: false,
	forks: true,
	closesSessions: false,
	deletesSessions: false,
	reportsModels: false,
};

function row(sessionId: string): SessionInfo {
	return { sessionId, cwd: "/vault", title: sessionId, updatedAt: "2026-12-14T00:00:00Z" };
}

function props(forkBlockedSessionId: string | null, caps = CAPS) {
	const onForkSession = vi.fn(async () => {});
	return {
		onForkSession,
		p: {
			app: new App(),
			sessions: [row("helper-1"), row("other")],
			loading: false,
			error: null,
			hasMore: false,
			currentCwd: "/vault",
			loadSessionMessages: vi.fn(async () => null),
			capabilities: caps,
			localSessionIds: new Set(["helper-1", "other"]),
			isAgentReady: true,
			debugMode: false,
			initialSource: "local" as const,
			agentSessionCache: null,
			agentLabels: {},
			currentAgentLabel: "Kiro CLI",
			forkBlockedSessionId,
			onRestoreSession: vi.fn(async () => {}),
			onForkSession,
			onDeleteSession: vi.fn(),
			onEditTitle: vi.fn(),
			onLoadMore: vi.fn(),
			onFetchSessions: vi.fn(),
			onSourceChange: vi.fn(),
			onClose: vi.fn(),
		},
	};
}

function forkButtons(container: HTMLElement): HTMLElement[] {
	return Array.from(
		container.querySelectorAll<HTMLElement>(".agent-client-session-history-fork-icon"),
	);
}

describe("history modal fork action in a helper tab", () => {
	afterEach(cleanup);

	it("shows the helper's own row disabled with the tooltip, and forks other rows", () => {
		const { p, onForkSession } = props("helper-1");
		const { container } = render(<SessionHistoryContent {...p} />);
		const [own, other] = forkButtons(container);
		expect(own.getAttribute("aria-disabled")).toBe("true");
		expect(own.getAttribute("aria-label")).toBe(
			"Fork session into a new tab – not available in a helper tab while its parent tab runs it.",
		);
		fireEvent.click(own);
		expect(onForkSession).not.toHaveBeenCalled();
		expect(other.getAttribute("aria-disabled")).toBeNull();
		fireEvent.click(other);
		expect(onForkSession).toHaveBeenCalledWith("other", "/vault");
	});

	it("leaves every row as today in an ordinary tab", () => {
		const { p } = props(null);
		const { container } = render(<SessionHistoryContent {...p} />);
		expect(forkButtons(container).every((b) => b.getAttribute("aria-disabled") === null)).toBe(true);
	});

});
