/**
 * b3 delta-2 ("a user rename names the helper everywhere"), the smoke
 * finding: a renamed helper keeps its engine title in the Helpers list and
 * on the parent's tool call rows.
 *
 * Real stores (R2): a real `SettingsService` and its `SessionStore`; the
 * rename goes through `sessionStore.renameSession`, as a tab rename does.
 * The tray is fed the way ChatPanel feeds it (`useSettings(plugin)`), and
 * the tool call rows read the production ports from `createHelperLinkPorts`.
 * Only the Obsidian stub and the engine title (the `acp/` port) are faked.
 *
 * - T36b: tray row title, "Stop ‹title›" and a nested row's "Started by".
 * - T36c: "Open helper ‹title›" and "Runs in helper ‹title›".
 * - T36d: a save that only bumps `updatedAt` re-renders no tool call row.
 * - T36f: the §4 sender name for a renamed helper whose tab is closed.
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta-2, a user rename names the helper]].
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import * as React from "react";

vi.mock("obsidian", () => ({
	FileSystemAdapter: class {},
	Platform: { isMacOS: true, isWin: false, isLinux: false },
	setIcon: () => {},
	setTooltip: (el: HTMLElement, text: string) => el.setAttribute("aria-label", text),
	Notice: class {},
}));

import { SettingsService } from "../../services/settings-service";
import { DEFAULT_SETTINGS } from "../../services/settings-normalizer";
import type AgentClientPlugin from "../../plugin";
import type { AgentClientPluginSettings } from "../../plugin";
import type { HelperRowFacts } from "../../types/session";
import { useSettings } from "../../hooks/useSettings";
import { HelperTray, type HelperRowsSource } from "../HelperTray";
import { HelperLinkContext, ToolCallBlock } from "../ToolCallBlock";
import { createHelperLinkPorts } from "../helper-link-ports";
import { deriveSenderLabel } from "../../resolvers/helper-tab";
import type { MessageContent } from "../../types/chat";

type ToolCall = Extract<MessageContent, { type: "tool_call" }>;

afterEach(cleanup);

function makeStores() {
	const initial: AgentClientPluginSettings = {
		...DEFAULT_SETTINGS,
		savedSessions: [],
		perLeafTabStates: [],
	};
	const plugin = {
		settings: initial,
		saveSettings: async () => {},
		getLiveSessionIds: () => [],
		app: { vault: { adapter: {} } },
		mcpAuthManager: { getPending: () => [], onChange: () => () => {} },
	} as unknown as AgentClientPlugin & { settingsService: SettingsService };
	const svc = new SettingsService(initial, plugin);
	(plugin as { settingsService: SettingsService }).settingsService = svc;
	return { plugin, svc };
}

async function linkHelper(svc: SettingsService, sessionId: string, title: string) {
	await svc.sessionStore.recordHelperLink({
		sessionId,
		parentSessionId: "P",
		agentId: "kiro-cli",
		cwd: "/w",
		title,
	});
}

async function rename(svc: SettingsService, sessionId: string, title: string) {
	await act(async () => {
		await svc.sessionStore.renameSession({
			sessionId,
			agentId: "kiro-cli",
			cwd: "/w",
			title,
			createIfMissing: false,
		});
	});
}

function facts(over: Partial<HelperRowFacts>): HelperRowFacts {
	return {
		sessionId: "H",
		parentSessionId: "P",
		title: "Engine title",
		reportedStatus: null,
		currentTurnId: "t",
		openInteractions: 0,
		oldestInteractionOpenedAt: null,
		turnStartedAt: 0,
		lastTurnEnd: null,
		lastActivity: null,
		linkedAt: 0,
		pending: false,
		startedBy: null,
		tabless: true,
		heldByOwner: false,
		...over,
	};
}

/** ChatPanel's feed: the settings snapshot's saved records, as a prop. */
function TrayAsChatPanelFeedsIt({ plugin, rows }: { plugin: AgentClientPlugin; rows: HelperRowFacts[] }) {
	const settings = useSettings(plugin);
	const source = React.useMemo<HelperRowsSource>(
		() => ({ getHelperRows: () => rows, onHelperRowsChange: () => () => {} }),
		[rows],
	);
	return (
		<HelperTray
			source={source}
			savedSessions={settings.savedSessions}
			isActive={false}
			onOpenHelper={() => {}}
			onReview={() => {}}
			onStop={() => {}}
			chatSessionId={null}
			chatRecordId={null}
			onClear={() => {}}
			now={() => 0}
		/>
	);
}

describe("T36b: the Helpers list shows a rename without a registry change", () => {
	it("row title, Stop's name and a nested row's Started by follow the renamed records", async () => {
		const { plugin, svc } = makeStores();
		await linkHelper(svc, "H", "Engine title");
		await linkHelper(svc, "N", "Nested engine");
		const rows = [
			facts({}),
			facts({ sessionId: "N", title: "Nested engine", startedBy: { sessionId: "H", engineTitle: "Engine title" } }),
		];
		render(<TrayAsChatPanelFeedsIt plugin={plugin} rows={rows} />);
		expect(screen.getByRole("button", { name: "Engine title" })).toBeTruthy();

		await rename(svc, "H", "My helper");

		expect(screen.getByRole("button", { name: "My helper" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Engine title" })).toBeNull();
		expect(screen.getByRole("button", { name: "Stop My helper" })).toBeTruthy();
		const nestedRow = screen.getByRole("button", { name: "Nested engine" }).closest(".agent-client-helper-tray-row");
		expect(nestedRow?.getAttribute("aria-label")).toBe("Started by My helper");
	});
});

function spawnCall(): ToolCall {
	return {
		type: "tool_call",
		toolCallId: "spawn-1",
		title: "Create Session",
		status: "completed",
		kind: "other",
		rawOutput: { sessionId: "H", relationshipRecorded: true },
	} as ToolCall;
}

function askedByCall(): ToolCall {
	return {
		type: "tool_call",
		toolCallId: "H:a1",
		title: "Helper Engine title wants to: Run ls",
		status: "completed",
		kind: "execute",
		askedBy: "H",
		permissionRequest: {
			requestId: "r1",
			options: [{ optionId: "yes", name: "Yes", kind: "allow_once" }],
			selectedOptionId: "yes",
			isActive: false,
		},
	} as unknown as ToolCall;
}

function plainCall(): ToolCall {
	return {
		type: "tool_call",
		toolCallId: "ls-1",
		title: "Run ls",
		status: "completed",
		kind: "execute",
	} as ToolCall;
}

function renderRows(
	plugin: AgentClientPlugin & { settingsService: SettingsService },
	calls: ToolCall[],
	onRender?: (id: string) => void,
) {
	const ports = createHelperLinkPorts({
		settings: plugin.settingsService,
		engineTitle: (id) => (id === "H" ? "Engine title" : null),
		openHelper: () => {},
	});
	const rows = calls.map((c) =>
		onRender ? (
			<React.Profiler key={c.toolCallId} id={c.toolCallId} onRender={(id) => onRender(id)}>
				<ToolCallBlock content={c} plugin={plugin} />
			</React.Profiler>
		) : (
			<ToolCallBlock key={c.toolCallId} content={c} plugin={plugin} />
		),
	);
	return render(<HelperLinkContext.Provider value={ports}>{rows}</HelperLinkContext.Provider>);
}

describe("T36c: Open helper and Runs in helper show a rename", () => {
	it("the button's accessible name and the line read the rename after renameSession", async () => {
		const { plugin, svc } = makeStores();
		await linkHelper(svc, "H", "Engine title");
		const view = renderRows(plugin, [spawnCall(), askedByCall()]);
		expect(screen.getByRole("button", { name: "Open helper Engine title" })).toBeTruthy();
		expect(view.container.textContent).toContain("Runs in helper Engine title");

		await rename(svc, "H", "My helper");

		expect(screen.getByRole("button", { name: "Open helper My helper" })).toBeTruthy();
		expect(view.container.textContent).toContain("Runs in helper My helper");
		expect(view.container.textContent).not.toContain("Runs in helper Engine title");
	});
});

describe("T36d: a save that only bumps updatedAt re-renders no tool call row", () => {
	it("neither a plain row nor a helper-link row whose title didn't change commits", async () => {
		const { plugin, svc } = makeStores();
		await linkHelper(svc, "H", "Engine title");
		const commits: string[] = [];
		renderRows(plugin, [plainCall(), spawnCall()], (id) => commits.push(id));
		commits.length = 0;
		const before = svc.getSnapshot().savedSessions;

		await act(async () => {
			await svc.sessionStore.recordTurnSave({
				sessionId: "H",
				agentId: "kiro-cli",
				cwd: "/w",
				messages: [
					{ id: "m1", role: "user", content: [{ type: "text", text: "hi" }], timestamp: new Date(0) },
				],
				now: "2026-12-15T10:00:00.000Z",
			});
		});
		// The save gave the store a new array and the record a new updatedAt.
		const after = svc.getSnapshot().savedSessions;
		expect(after).not.toBe(before);
		expect(after.find((s) => s.sessionId === "H")?.updatedAt).toBe("2026-12-15T10:00:00.000Z");
		expect(after.find((s) => s.sessionId === "H")?.title).toBe("Engine title");
		expect(commits).toEqual([]);

		await rename(svc, "H", "My helper");
		expect(commits).toEqual(["spawn-1"]);
	});
});

describe("T36f: a renamed helper's notify names it by the rename once its tab is closed", () => {
	it("the sender lookup after the tab label is the title rule", async () => {
		const { plugin, svc } = makeStores();
		await linkHelper(svc, "H", "Engine title");
		const ports = createHelperLinkPorts({
			settings: plugin.settingsService,
			engineTitle: () => "Engine title",
			openHelper: () => {},
		});
		const lookups = { tabLabel: () => null, engineTitle: ports.helperTitle };
		expect(deriveSenderLabel("H", lookups, "?")).toBe("Engine title");
		await rename(svc, "H", "My helper");
		expect(deriveSenderLabel("H", lookups, "?")).toBe("My helper");
	});
});
