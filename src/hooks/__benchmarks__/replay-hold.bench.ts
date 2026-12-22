import { act, renderHook } from "@testing-library/react";
import { bench, describe } from "vitest";

import { useAgentMessages } from "../useAgentMessages";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate } from "../../types/session";

/**
 * I526 § Hot-path cost.
 *
 * - "enqueue live chunk": `enqueueUpdate` for a live agent chunk with no hold
 *   open, 1,000 per iteration (per-update cost = mean / 1000). Pass bar:
 *   within +25 ns per update of `origin/main` (where the hold doesn't exist,
 *   the same bench measures today's path).
 * - "held replay release": a replay shaped like the reported helper's
 *   (2,582 session info, 404 tool calls and 404 updates, 214 thoughts, 23
 *   agent and 4 user chunks → about 410 rows), held, then released as one
 *   commit. This is the single commit's apply-and-state cost, without the
 *   DOM render.
 *
 * Run: `npm run bench`.
 */

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;
const settingsAccess = {
	getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
} as unknown as ISettingsAccess;
const client = {
	sendPrompt: async () => ({ stopReason: "end_turn" }),
	beginRetire: () => {},
	holdsRequest: () => false,
	isAttached: () => false,
} as unknown as AcpClient;
const session = {
	sessionId: "S",
	authMethods: [],
	promptCapabilities: { embeddedContext: true, image: false, audio: false },
} as unknown as ChatSession;

function mount() {
	return renderHook(() => useAgentMessages(client, settingsAccess, vaultAccess, session, () => {}));
}

const live: SessionUpdate[] = Array.from(
	{ length: 1000 },
	(_, i) => ({ type: "agent_message_chunk", sessionId: "S", text: `x${i}` }) as SessionUpdate,
);

/** The reported helper's replay shape, in a plausible order. */
function replayShape(): SessionUpdate[] {
	const out: SessionUpdate[] = [];
	const r = (u: Record<string, unknown>) => out.push({ ...u, sessionId: "S", replayed: true } as SessionUpdate);
	let info = 2582;
	let thoughts = 214;
	let agent = 23;
	for (let turn = 0; turn < 4; turn++) {
		r({ type: "user_message_chunk", text: `Prompt ${turn}` });
		for (let t = 0; t < 101; t++) {
			const id = `t${turn}-${t}`;
			if (thoughts-- > 0) r({ type: "agent_thought_chunk", text: "thinking" });
			r({ type: "tool_call", toolCallId: id, title: `Run ${id}`, status: "pending" });
			for (let k = 0; k < 6 && info-- > 0; k++) r({ type: "session_info_update" });
			r({ type: "tool_call_update", toolCallId: id, status: "completed", content: [{ type: "content", content: { type: "text", text: "ok ".repeat(200) } }] });
			if (t % 18 === 0 && agent-- > 0) r({ type: "agent_message_chunk", text: "Progress note. ".repeat(20) });
		}
	}
	while (info-- > 0) r({ type: "session_info_update" });
	return out;
}
const REPLAY = replayShape();

describe("I526 replay hold", () => {
	const enqueueHook = mount();
	bench("enqueue live chunk (no hold) ×1000", () => {
		const enqueue = enqueueHook.result.current.enqueueUpdate;
		for (const u of live) enqueue(u);
	});

	bench("held replay release (3,636 updates)", () => {
		const h = mount();
		const release = h.result.current.beginReplayHold();
		act(() => {
			for (const u of REPLAY) h.result.current.enqueueUpdate(u);
		});
		act(() => release());
		h.unmount();
	});
});
