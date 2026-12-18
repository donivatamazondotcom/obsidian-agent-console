import type { AnyMessage } from "@agentclientprotocol/sdk";
import { getLogger } from "../utils/logger";

/**
 * `session/update` kinds the SDK's stable v1 schema accepts (2.15.0). The SDK
 * parses every `session/update` in its own router before any app handler runs,
 * and logs a console error for each one it rejects (an unstable-only kind such
 * as `prompt_suggestions_update`, or an agent's own kind). Kept in step with
 * `@agentclientprotocol/sdk/schema/v1/schema.json` by a unit test (I459 A7).
 */
export const STABLE_UPDATE_KINDS: ReadonlySet<string> = new Set([
	"user_message_chunk",
	"agent_message_chunk",
	"agent_thought_chunk",
	"tool_call",
	"tool_call_update",
	"plan",
	"plan_update",
	"plan_removed",
	"available_commands_update",
	"current_mode_update",
	"config_option_update",
	"session_info_update",
	"usage_update",
	"notice",
	"compaction_update",
	"compaction_summary_chunk",
	"subagent_update",
	"session_message",
	"session_message_chunk",
]);

/** The kind of a `session/update` notification, or null for any other message. */
function updateKind(message: AnyMessage): string | null {
	const m = message as {
		method?: unknown;
		id?: unknown;
		params?: { update?: { sessionUpdate?: unknown } };
	};
	if (m.method !== "session/update" || m.id !== undefined) return null;
	const kind = m.params?.update?.sessionUpdate;
	return typeof kind === "string" ? kind : "(none)";
}

/**
 * The SDK's incoming message stream with `session/update` notifications of
 * kinds the stable schema rejects removed (I459 A7). Pull-based with a
 * high-water mark of 0, so it holds no messages of its own: a read failure
 * reaches the reader only after every message the SDK queued before it, as
 * the SDK intends. A `TransformStream` via `pipeThrough` would drop those.
 * Each dropped kind is logged once per stream.
 */
export function filterUpdateKinds(
	source: ReadableStream<AnyMessage>,
	log: (kind: string) => void = (kind) =>
		getLogger().debug(`[AcpClient] Dropped session/update of kind "${kind}" (not in the stable ACP schema)`),
): ReadableStream<AnyMessage> {
	const reader = source.getReader();
	const logged = new Set<string>();
	return new ReadableStream<AnyMessage>(
		{
			async pull(controller) {
				for (;;) {
					let result: ReadableStreamReadResult<AnyMessage>;
					try {
						result = await reader.read();
					} catch (error) {
						controller.error(error);
						return;
					}
					if (result.done) {
						controller.close();
						return;
					}
					const kind = updateKind(result.value);
					if (kind !== null && !STABLE_UPDATE_KINDS.has(kind)) {
						if (!logged.has(kind)) {
							logged.add(kind);
							log(kind);
						}
						continue;
					}
					controller.enqueue(result.value);
					return;
				}
			},
			cancel(reason) {
				return reader.cancel(reason);
			},
		},
		{ highWaterMark: 0 },
	);
}
