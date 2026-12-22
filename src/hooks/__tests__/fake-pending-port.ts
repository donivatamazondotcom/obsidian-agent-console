/**
 * A fake of the AcpClient's permission-wait port (b3 §1: the hook reads
 * whether the tab's own request waits from the manager, not from rows).
 * `observe` follows the rows PermissionManager emits for the tab's
 * session: a request row adds its request, an answered or cancelled row
 * removes it. Tests that feed those rows call `observe` on each one.
 */
import type { SessionUpdate } from "../../types/session";

export function createPendingPort(sessionId = "s1") {
	const pending = new Set<string>();
	const listeners = new Set<(id: string) => void>();
	return {
		port: {
			hasPendingWait: (id: string) => id === sessionId && pending.size > 0,
			// [[Pending approvals when a chat clears]] §3: the manager holds a
			// request only while it waits (a restored row's request doesn't).
			holdsRequest: (requestId: string) => pending.has(requestId),
			onPendingWaitChange: (listener: (id: string) => void) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
		},
		observe(update: SessionUpdate): void {
			if (update.type !== "tool_call" && update.type !== "tool_call_update") return;
			if (update.sessionId && update.sessionId !== sessionId) return;
			// A row shown here for another session's request isn't this tab's own.
			if ((update as { askedBy?: string }).askedBy) return;
			const req = (update as { permissionRequest?: { requestId: string; selectedOptionId?: string; isCancelled?: boolean } })
				.permissionRequest;
			if (!req) return;
			const before = pending.size;
			if (req.selectedOptionId || req.isCancelled) pending.delete(req.requestId);
			else pending.add(req.requestId);
			if (pending.size !== before) for (const l of [...listeners]) l(sessionId);
		},
		clear(): void {
			if (pending.size === 0) return;
			pending.clear();
			for (const l of [...listeners]) l(sessionId);
		},
	};
}
