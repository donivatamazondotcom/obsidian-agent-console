/**
 * I459 B3, B4: the pure decisions behind the briefing's delivery.
 *
 * Spec: I459 spec delta § B3, B4, tests T06, T08e, T09, T09b, T09c, T11b,
 * T11c, T12, T12f.
 */
import { describe, expect, it } from "vitest";
import {
	decideSystemPromptFlags,
	systemPromptForReconnect,
	type SystemPromptBindInput,
} from "../system-prompt-delivery";
import {
	decideFirstMessage,
	isFirstMessageOfChat,
	sendsSystemInstruction,
} from "../first-message";

const base: SystemPromptBindInput = {
	kind: "load",
	takesSystemPrompt: true,
	offered: false,
	sent: false,
	hasAnyUserMessage: true,
};

describe("I459 B3: decideSystemPromptFlags", () => {
	it("delivered exactly when the binding request carried the field", () => {
		for (const kind of ["new", "load", "resume", "fork"] as const) {
			expect(
				decideSystemPromptFlags({ ...base, kind, offered: true, sent: true }),
			).toEqual({ systemPromptDelivered: true, needsInPromptInstruction: false });
		}
	});

	it("T09: no entry and a sent message → neither flag", () => {
		expect(decideSystemPromptFlags(base)).toEqual({
			systemPromptDelivered: false,
			needsInPromptInstruction: false,
		});
	});

	it("T09b: no entry, capable agent, no user message → in-prompt briefing", () => {
		expect(
			decideSystemPromptFlags({ ...base, hasAnyUserMessage: false })
				.needsInPromptInstruction,
		).toBe(true);
	});

	it("T09c: user messages without sentAt still count, on Claude and on Kiro V2", () => {
		// hasAnyUserMessage is true for a pre-11/15 transcript.
		expect(decideSystemPromptFlags(base).needsInPromptInstruction).toBe(false);
		expect(
			decideSystemPromptFlags({ ...base, takesSystemPrompt: false })
				.needsInPromptInstruction,
		).toBe(false);
	});

	it("T11b/T11c: a saved text refused on load or resume → in-prompt briefing", () => {
		for (const kind of ["load", "resume"] as const) {
			expect(
				decideSystemPromptFlags({ ...base, kind, offered: true }),
			).toEqual({ systemPromptDelivered: false, needsInPromptInstruction: true });
		}
	});

	it("review M2: no saved text, but the record says the session got systemPrompt at bind → in-prompt briefing", () => {
		expect(
			decideSystemPromptFlags({ ...base, boundWithSystemPrompt: true })
				.needsInPromptInstruction,
		).toBe(true);
	});

	it("review L2: a server fork that refused the source's text → in-prompt briefing", () => {
		expect(
			decideSystemPromptFlags({ ...base, kind: "fork", offered: true })
				.needsInPromptInstruction,
		).toBe(true);
		expect(
			decideSystemPromptFlags({ ...base, kind: "fork", offered: false })
				.needsInPromptInstruction,
		).toBe(false);
	});

	it("new leaves the in-prompt path to decideFirstMessage; a fork with nothing offered arms nothing", () => {
		for (const kind of ["new", "fork"] as const) {
			expect(
				decideSystemPromptFlags({ ...base, kind, offered: kind === "new", hasAnyUserMessage: false })
					.needsInPromptInstruction,
			).toBe(false);
		}
	});

	it("a non-capable agent never arms it", () => {
		expect(
			decideSystemPromptFlags({
				...base,
				takesSystemPrompt: false,
				offered: true,
				hasAnyUserMessage: false,
			}).needsInPromptInstruction,
		).toBe(false);
	});
});

describe("I459 B4: systemPromptForReconnect", () => {
	const saved = { text: "brief /v", cwd: "/v", vaultRoot: "/v" };

	it("T08: same paths → the saved text, byte for byte", () => {
		const r = systemPromptForReconnect({
			saved,
			cwd: "/v",
			vaultRoot: "/v",
			compose: () => "never",
		});
		expect(r).toEqual({ kind: "saved", value: saved });
	});

	it("T08e: other paths (another device) → this device's fresh compose", () => {
		const r = systemPromptForReconnect({
			saved,
			cwd: "C:\\vault",
			vaultRoot: "C:\\vault",
			compose: () => "brief C:\\vault",
		});
		expect(r).toEqual({
			kind: "recomposed",
			value: { text: "brief C:\\vault", cwd: "C:\\vault", vaultRoot: "C:\\vault" },
		});
	});

	it("review r2 M2: no entry but the record marks the session → a fresh compose", () => {
		expect(
			systemPromptForReconnect({
				saved: undefined,
				cwd: "/v",
				vaultRoot: "/v",
				compose: () => "fresh",
				boundWithSystemPrompt: true,
			}),
		).toEqual({ kind: "recomposed", value: { text: "fresh", cwd: "/v", vaultRoot: "/v" } });
	});

	it("no entry → nothing", () => {
		expect(
			systemPromptForReconnect({ saved: undefined, cwd: "/v", vaultRoot: "/v", compose: () => "x" }),
		).toEqual({ kind: "none" });
	});
});

describe("I459 B3: the first-message decision", () => {
	it("T06: a new chat whose session took systemPrompt keeps the title rubric but sends no wrapper", () => {
		const kind = decideFirstMessage({
			transcriptLength: 0,
			continuesExistingSession: false,
			freshSessionAfterFallback: false,
		});
		expect(isFirstMessageOfChat(kind)).toBe(true);
		expect(sendsSystemInstruction(kind, true)).toBe(false);
		expect(sendsSystemInstruction(kind, false)).toBe(true);
	});

	it("T12: fresh-after-fallback on a capable agent → no in-prompt block, no new title", () => {
		const kind = decideFirstMessage({
			transcriptLength: 4,
			continuesExistingSession: true,
			freshSessionAfterFallback: true,
		});
		expect(kind).toBe("new-agent-session");
		expect(isFirstMessageOfChat(kind)).toBe(false);
		expect(sendsSystemInstruction(kind, true)).toBe(false);
	});

	it("T12f: needsInPromptInstruction → the in-prompt briefing once, without a new title", () => {
		const kind = decideFirstMessage({
			transcriptLength: 4,
			continuesExistingSession: true,
			freshSessionAfterFallback: false,
			needsInPromptInstruction: true,
		});
		expect(kind).toBe("new-agent-session");
		expect(isFirstMessageOfChat(kind)).toBe(false);
		expect(sendsSystemInstruction(kind)).toBe(true);
		// Consumed: the next send continues.
		expect(
			decideFirstMessage({
				transcriptLength: 6,
				continuesExistingSession: true,
				freshSessionAfterFallback: false,
				needsInPromptInstruction: false,
			}),
		).toBe("continuing");
	});
});
