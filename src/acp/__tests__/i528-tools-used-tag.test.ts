/**
 * [[I528 Claude load replay shows tools-used markup in a Message from row]]:
 * on `session/load`, `claude-agent-acp` 0.117.1 builds a foreground
 * sub-agent's reply (`<launchId>:reply`) from the raw Agent tool_result,
 * because the replay passes no `tool_use_result`. Its hand-back unwrap keeps
 * Claude Code's `<tools-used-before-summary>` line as a harness note, so the
 * reply text starts with that tag. The frame below is the reply as the
 * adapter sends it for the T04 transcript (`162e777d…`, reply "10").
 */
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpHandler } from "../acp-handler";
import { PermissionManager } from "../permission-handler";
import type { SessionUpdate } from "../../types/session";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];
const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

const P = "parent-1";
const C = "child-1";

function setup() {
	const received: SessionUpdate[] = [];
	// eslint-disable-next-line prefer-const
	let handler: AcpHandler;
	const perm = new PermissionManager({ onSessionUpdate: (u) => handler.emitSessionUpdate(u) }, () => false);
	const terminals = {
		createTerminal: vi.fn(() => "t"),
		getOutput: vi.fn(() => ({ output: "", truncated: false })),
		waitForExit: vi.fn(() => Promise.resolve({ exitCode: 0 })),
		killTerminal: vi.fn(() => true),
		releaseTerminal: vi.fn(() => true),
		killAllTerminals: vi.fn(),
		hasLiveTerminals: vi.fn(() => false),
	};
	handler = new AcpHandler(
		perm,
		terminals as unknown as Terminals,
		() => "/w",
		() => P,
		logger,
		() => "posix",
		() => false,
		() => false,
		null,
	);
	handler.onSessionUpdate((u) => received.push(u));
	return { handler, received };
}

const frame = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;

async function replyWith(text: string) {
	const { handler, received } = setup();
	await handler.sessionUpdate(
		frame(P, {
			sessionUpdate: "subagent_update",
			sessionId: C,
			title: "Count three",
			description: "general-purpose",
			state: { state: "idle", stopReason: "end_turn" },
		}),
	);
	await handler.sessionUpdate(
		frame(P, {
			sessionUpdate: "session_message",
			messageId: "toolu_x:reply",
			senderSessionId: C,
			recipientSessionId: P,
			content: [{ type: "text", text }],
		}),
	);
	return received.filter((u): u is Extract<SessionUpdate, { type: "session_message" }> => u.type === "session_message");
}

const TAG = "<tools-used-before-summary>Bash</tools-used-before-summary>";
const LABEL = "[Agent stopped at its turn limit — the output below is partial]";

describe("I528 a sub-agent reply that carries Claude Code's tools-used tag", () => {
	it("load replay: the Message from row carries the report, not the tag", async () => {
		const [msg] = await replyWith(`${TAG}\n\n10`);
		expect(msg).toMatchObject({ direction: "from", peerSessionId: C });
		expect(msg.text).toBe("10");
	});

	it("empty report (live or load): the indented, headerless tag line leaves an empty text", async () => {
		const [msg] = await replyWith("  <tools-used-before-summary>Bash, Read</tools-used-before-summary>");
		expect(msg).toMatchObject({ direction: "from", peerSessionId: C });
		expect(msg.text).toBe("");
	});

	it("turn limit: the tag after the adapter's label goes, the label and report stay", async () => {
		const [msg] = await replyWith(`${LABEL}\n\n${TAG}\n\n10`);
		expect(msg.text).toBe(`${LABEL}\n\n10`);
	});

	it("a tag paragraph at the end leaves no trailing newline", async () => {
		const [msg] = await replyWith(`10\n\n${TAG}`);
		expect(msg.text).toBe("10");
	});

	it("the tag inside a line is the agent's text and stays", async () => {
		const text = `I saw ${TAG} in the log`;
		const [msg] = await replyWith(text);
		expect(msg.text).toBe(text);
	});

	it("accepted cost: a report that quotes the tag on a line of its own loses that line", async () => {
		const [msg] = await replyWith(`Found this:\n${TAG}\nend`);
		expect(msg.text).toBe("Found this:\nend");
	});
});
