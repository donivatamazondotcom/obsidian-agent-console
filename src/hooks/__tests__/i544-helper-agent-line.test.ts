/**
 * I544 P1: a chat with helper sessions on tells its agent, once per mode id
 * in a Kiro session, to start helpers on this chat's agent. Without it a
 * `create_session` with no `agent` runs Kiro's bundled default agent, which
 * asks before every tool (47 of 91 asks in the I544 evidence).
 *
 * Drives `useAgentMessages.sendMessage` and asserts the content handed to
 * `sendPrompt` (the boundary the agent reads), as the b3 status-block tests do.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import { stripInjectedPromptText } from "../../services/message-sender";
import type { PromptContent } from "../../types/chat";
import type { SessionConfigOption } from "../../types/session";

type AMParams = Parameters<typeof useAgentMessages>;

const localOn: SessionConfigOption = {
	id: "sessionToolsLocal",
	name: "Local sessions",
	type: "select",
	currentValue: "on",
	options: [
		{ value: "on", name: "On" },
		{ value: "off", name: "Off" },
	],
};

const modeOption = (current: string): SessionConfigOption => ({
	id: "mode",
	name: "Agent",
	category: "mode",
	type: "select",
	currentValue: current,
	options: [
		{ value: "my-agent", name: "My Agent" },
		{ value: "reviewer", name: "Reviewer" },
		{ value: "kiro_default", name: "Default" },
	],
});

interface Opts {
	mode?: string | null;
	helpers?: boolean;
	isHelperTab?: boolean;
	fail?: () => boolean;
}

function mount(opts: Opts = {}) {
	const sent: PromptContent[][] = [];
	const agentClient = {
		sendPrompt: vi.fn(async (_sid: string, content: PromptContent[]) => {
			sent.push(content);
			if (opts.fail?.()) throw new Error("boom");
			return undefined;
		}),
	} as unknown as AMParams[0];
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "off", windowsWslMode: false }),
	} as unknown as AMParams[1];
	const vaultAccess = { getAllFiles: () => [], readNote: async () => "" } as unknown as AMParams[2];
	const state = {
		session: {
			sessionId: "P",
			promptCapabilities: { embeddedContext: false },
			authMethods: [],
			configOptions: [
				...(opts.helpers === false ? [] : [localOn]),
				...(opts.mode === null ? [] : [modeOption(opts.mode ?? "my-agent")]),
			],
		} as unknown as AMParams[3],
	};
	const hook = renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, state.session, vi.fn()),
	);
	let first = true;
	const send = async (text: string) => {
		const isFirstMessage = first;
		first = false;
		await act(async () => {
			await hook.result.current
				.sendMessage(text, {
					vaultBasePath: "/vault",
					contextNotes: [],
					isFirstMessage,
					isHelperTab: opts.isHelperTab,
				})
				.catch(() => {});
		});
	};
	const setMode = (mode: string) => {
		state.session = {
			...(state.session as object),
			configOptions: [localOn, modeOption(mode)],
		} as unknown as AMParams[3];
		hook.rerender();
	};
	return { sent, send, setMode };
}

const lineOf = (content: PromptContent[] | undefined) =>
	(content ?? [])
		.map((b) => (b.type === "text" ? b.text : ""))
		.find((t) => t.startsWith("<obsidian_helper_agent>")) ?? null;

describe("I544 P1: helpers start on this chat's agent", () => {
	it("turn 1 carries the line with the mode id; turn 2 with the same mode doesn't", async () => {
		const m = mount();
		await m.send("plan the work");
		const line = lineOf(m.sent[0]);
		expect(line).toContain('pass `agent: "my-agent"`');
		expect(line).toContain("unless the user asked for another agent");
		expect(line).toContain("tell helpers that start helpers to do the same");
		await m.send("next");
		expect(lineOf(m.sent[1])).toBeNull();
	});

	it("after a switch to another agent, the next turn carries the new id", async () => {
		const m = mount();
		await m.send("one");
		m.setMode("reviewer");
		await m.send("two");
		expect(lineOf(m.sent[1])).toContain('pass `agent: "reviewer"`');
	});

	it("a restored session's first turn carries it (memory starts empty)", async () => {
		const first = mount();
		await first.send("before restart");
		const restored = mount();
		await restored.send("after restart");
		expect(lineOf(restored.sent[0])).toContain('agent: "my-agent"');
	});

	it("leaves the line out on Kiro's default agent, an unknown mode, or with helpers off", async () => {
		const onDefault = mount({ mode: "kiro_default" });
		await onDefault.send("x");
		expect(lineOf(onDefault.sent[0])).toBeNull();
		const onVibe = mount({ mode: "vibe" });
		await onVibe.send("x");
		expect(lineOf(onVibe.sent[0])).toBeNull();
		const unknown = mount({ mode: null });
		await unknown.send("x");
		expect(lineOf(unknown.sent[0])).toBeNull();
		const off = mount({ helpers: false });
		await off.send("x");
		expect(lineOf(off.sent[0])).toBeNull();
		const helperTab = mount({ isHelperTab: true });
		await helperTab.send("x");
		expect(lineOf(helperTab.sent[0])).toBeNull();
	});

	it("a / first turn carries no line, and the next turn does", async () => {
		const m = mount();
		await m.send("/compact");
		expect(lineOf(m.sent[0])).toBeNull();
		await m.send("hello");
		expect(lineOf(m.sent[1])).toContain('agent: "my-agent"');
	});

	it("a failed send doesn't count as sent", async () => {
		let fail = true;
		const m = mount({ fail: () => fail });
		await m.send("first");
		expect(lineOf(m.sent[0])).not.toBeNull();
		fail = false;
		await m.send("second");
		expect(lineOf(m.sent[1])).toContain('agent: "my-agent"');
	});

	it("sits after the system instruction, and a replayed user chunk strips to the user's words", async () => {
		const m = mount();
		await m.send("plan the work");
		const texts = m.sent[0].map((b) => (b.type === "text" ? b.text : ""));
		const at = texts.findIndex((t) => t.startsWith("<obsidian_helper_agent>"));
		expect(at).toBeGreaterThan(-1);
		const sys = texts.findIndex((t) => t.startsWith("<obsidian_system_instruction>"));
		if (sys !== -1) expect(sys).toBeLessThan(at);
		const replayed = texts.join("\n\n");
		expect(stripInjectedPromptText(replayed).text.trim()).toBe("plan the work");
	});
});
