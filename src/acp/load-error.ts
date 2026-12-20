import { RequestError } from "@agentclientprotocol/sdk";

/**
 * I282: did the agent answer a `session/load` by rejecting the session, or
 * did the request never get a real answer?
 *
 * - `rejected`: the agent replied with a JSON-RPC error that means "I can't
 *   open that session". Kiro V2 and Codex send `-32603`, Claude Code `-32002`
 *   (I264 probe, 2026-11-02); `-32602` is a malformed or unknown id.
 *   `-32603` is also JSON-RPC's generic internal error, so a real internal
 *   error on a session that still exists reads as rejected. Accepted: the
 *   tab keeps the id and a send retries the load.
 * - `transport`: anything else: a closed connection, a timeout, an auth or
 *   cancel error, or a non-Error value. The session may still exist.
 *
 * Lives at the `acp/` edge so the SDK's error type never leaves it; callers
 * get a domain value.
 */
export type LoadErrorKind = "rejected" | "transport";

const SESSION_REJECTION_CODES: ReadonlySet<number> = new Set([
	-32603, -32602, -32002,
]);

export function classifyLoadError(error: unknown): LoadErrorKind {
	if (error instanceof RequestError && SESSION_REJECTION_CODES.has(error.code)) {
		return "rejected";
	}
	return "transport";
}

/**
 * I478: a `session/prompt` rejected because the SDK closed the connection
 * (its signal had aborted when the rejection arrived): the agent process
 * ended or the transport failed, not an answer from the agent. The message
 * is the cause's, so any banner reads as before.
 */
export class PromptConnectionClosedError extends Error {
	readonly code?: unknown;
	readonly data?: unknown;
	constructor(readonly cause: unknown) {
		super(cause instanceof Error ? cause.message : String(cause));
		this.name = "PromptConnectionClosedError";
		// The banner's title and suggestion read these (toAcpError).
		const c = cause as { code?: unknown; data?: unknown } | null;
		if (c && typeof c === "object") {
			this.code = c.code;
			this.data = c.data;
		}
	}
}

export type PromptErrorKind = "connectionClosed" | "other";

/** I478: classify a prompt failure (the error, or an AcpError's `originalError`). */
export function classifyPromptError(error: unknown): PromptErrorKind {
	if (error instanceof PromptConnectionClosedError) return "connectionClosed";
	const original = (error as { originalError?: unknown } | null | undefined)?.originalError;
	if (original instanceof PromptConnectionClosedError) return "connectionClosed";
	return "other";
}
