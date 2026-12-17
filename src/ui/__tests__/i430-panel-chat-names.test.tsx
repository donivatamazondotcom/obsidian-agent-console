/**
 * I430: a message row names a closed peer by the name its tab showed, not
 * by the engine's title (T28: tab B "Confirm ready to start", engine title
 * "Debug Obsidian Agent Console Plugin").
 *
 * Seams (R2): ChatPanel's naming factory `createPanelChatNames` over a real
 * `SettingsService` and `SessionStore` (the AI title lands through
 * `applySuggestedTitle`, as a tab's AI title does), fed into the public
 * `useAgentMessages` API the way ChatPanel feeds it. Only the holder lookup
 * (the view registry) and the engine title (the `acp/` port) are faked (R4).
 * Assertions are on the rows stored in message state and the names the
 * session-name pass gives (R3), written out (R5).
 *
 * - T2: a notify from B before and after B's tab closes stores one name.
 * - T2b: the §8 working row names B the same way.
 * - T3: an ID in assistant text resolves to the same name once B is closed.
 *
 * Spec: [[I430 I431 message row names fix plan]].
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { SettingsService } from "../../services/settings-service";
import { DEFAULT_SETTINGS } from "../../services/settings-normalizer";
import type AgentClientPlugin from "../../plugin";
import type { AgentClientPluginSettings } from "../../plugin";
import { useAgentMessages } from "../../hooks/useAgentMessages";
import { createPanelChatNames } from "../helper-link-ports";
import { createSessionNameResolver } from "../../resolvers/notify-row";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatMessage } from "../../types/chat";
import type { ChatSession, SessionUpdate } from "../../types/session";

const B = "sess_b0b0b0b0-1111-2222-3333-444455556666";
const LABEL = "Confirm ready to start";
const ENGINE = "Debug Obsidian Agent Console Plugin";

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
	return { svc };
}

/** B's tab got its AI title, which ChatPanel writes to B's record. */
async function bTitled(svc: SettingsService) {
	await svc.sessionStore.applySuggestedTitle({
		sessionId: B,
		agentId: "kiro-cli",
		cwd: "/w",
		suggestedTitle: LABEL,
	});
}

/** The panel's naming, with B's tab open until `close()`. */
function panelNames(svc: SettingsService) {
	let bOpen = true;
	const names = createPanelChatNames({
		settings: svc,
		viewRegistry: {
			findSessionHolder: (id: string) => (id === B && bOpen ? { label: LABEL } : null),
		},
		client: () => ({ getSessionTitle: (id: string) => (id === B ? ENGINE : null) }),
	});
	return { names, close: () => (bOpen = false) };
}

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

function hook() {
	const agentClient = { sendPrompt: vi.fn(), isAttached: () => false } as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "sess_a",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	return renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
}

async function feed(result: { current: ReturnType<typeof useAgentMessages> }, u: SessionUpdate) {
	act(() => result.current.enqueueUpdate(u));
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

const notify = (message: string, notifyId: string): SessionUpdate =>
	({
		type: "session_notification",
		sessionId: "sess_a",
		callerSessionId: B,
		message,
		severity: "info",
		notifyId,
	}) as SessionUpdate;

const senderLabels = (messages: ChatMessage[]) =>
	messages.flatMap((m) =>
		m.content[0]?.type === "session_notification" ? [m.content[0].senderLabel] : [],
	);

const systemNotes = (messages: ChatMessage[]) =>
	messages.flatMap((m) =>
		m.role === "system" && m.content[0]?.type === "system_note" ? [m.content[0].text] : [],
	);

describe("T2: a notify from a peer keeps its name after the peer's tab closes", () => {
	it("both stored rows say the tab's label", async () => {
		const { svc } = makeStores();
		await bTitled(svc);
		const { names, close } = panelNames(svc);
		const { result } = hook();
		act(() => result.current.setSenderLabelResolver(names.senderLookups));

		await feed(result, notify("ready?", "n1"));
		close();
		await feed(result, notify("still there?", "n2"));

		expect(senderLabels(result.current.messages)).toEqual([LABEL, LABEL]);
	});

	it("a helper sender keeps the engine title before its link placeholder", async () => {
		const { svc } = makeStores();
		await svc.sessionStore.recordHelperLink({
			sessionId: B,
			parentSessionId: "sess_a",
			agentId: "kiro-cli",
			cwd: "/w",
			title: "Helper of A",
		});
		const { names, close } = panelNames(svc);
		close();
		const { result } = hook();
		act(() => result.current.setSenderLabelResolver(names.senderLookups));
		await feed(result, notify("done", "n1"));
		expect(senderLabels(result.current.messages)).toEqual([ENGINE]);
	});
});

describe("T2b: the working row names a closed peer the same way", () => {
	it("Session ‹label› is working in this tab's Kiro process", async () => {
		const { svc } = makeStores();
		await bTitled(svc);
		const { names, close } = panelNames(svc);
		close();
		const { result } = hook();
		act(() => result.current.setSenderLabelResolver(names.senderLookups));
		await feed(result, {
			type: "session_working_here",
			sessionId: "sess_a",
			workingSessionId: B,
			title: ENGINE,
			rowId: "row-1",
		} as SessionUpdate);
		expect(systemNotes(result.current.messages)).toEqual([
			`Session ${LABEL} is working in this tab's Kiro process.`,
		]);
		expect(names.nameOf(B)).toBe(LABEL);
	});

	it("with no lookups set, the edge's title (today's text)", async () => {
		const { result } = hook();
		await feed(result, {
			type: "session_working_here",
			sessionId: "sess_a",
			workingSessionId: B,
			title: ENGINE,
			rowId: "row-1",
		} as SessionUpdate);
		expect(systemNotes(result.current.messages)).toEqual([
			`Session ${ENGINE} is working in this tab's Kiro process.`,
		]);
	});
});

describe("T3: a session ID in assistant text names a closed peer by its tab's label", () => {
	it("before and after the close", async () => {
		const { svc } = makeStores();
		await bTitled(svc);
		const { names, close } = panelNames(svc);
		const transcript: ChatMessage[] = [
			{
				id: "m1",
				role: "system",
				content: [
					{
						type: "session_notification",
						callerSessionId: B,
						senderLabel: LABEL,
						severity: "info",
						text: "ready?",
						notifyId: "n1",
					},
				],
				timestamp: new Date(0),
			},
		];
		const resolve = createSessionNameResolver({
			linkedHelperIds: () => [],
			messages: () => transcript,
			tabLabel: names.senderLookups.tabLabel,
			titleRule: names.titleRule,
		});
		expect(resolve(B)?.name).toBe(LABEL);
		close();
		expect(resolve(B)?.name).toBe(LABEL);
	});
});
