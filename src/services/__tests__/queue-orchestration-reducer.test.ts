import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
	queueOrchestrationReducer,
	initialQueueState,
	isQueued,
	type QueueEvent,
	type QueueEffect,
	type QueueOrchestrationState,
} from "../queue-orchestration-reducer";
import type { QueuedMessage } from "../../types/chat";

/**
 * Exhaustive transition + property tests for `queueOrchestrationReducer` — the
 * dispatch-owning single-slot reducer for queue-next-message (#82). These are
 * the regression guard the [[ChatPanel lifecycle harness proposal]] prescribed
 * (pure reducer + exhaustive transitions + fast-check properties) BEFORE the
 * ChatPanel effects are rewired, so the flush-vs-hold and raw-vs-wrapper
 * decisions are settled by the decision layer, not discovered by manual smoke.
 *
 * Converges with `decide-session-intent.test.ts` and `lifecycle-model.test.ts`.
 */

const MSG: QueuedMessage = { content: "hello" };
const MSG2: QueuedMessage = { content: "second" };
const FULL: QueueOrchestrationState = { pending: MSG };
const EMPTY: QueueOrchestrationState = { pending: null };

// ============================================================================
// Exhaustive transitions
// ============================================================================

describe("queueOrchestrationReducer — send events", () => {
	it("sendWhileReady → dispatch now (clear + raw flush), slot stays empty", () => {
		const r = queueOrchestrationReducer(EMPTY, {
			type: "sendWhileReady",
			message: MSG,
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([
			{ kind: "clearComposer" },
			{ kind: "flushDispatch", message: MSG },
		]);
	});

	it("sendWhileStreaming on empty slot → hold, no acquire, no dispatch", () => {
		const r = queueOrchestrationReducer(EMPTY, {
			type: "sendWhileStreaming",
			message: MSG,
		});
		expect(r.state.pending).toBe(MSG);
		expect(r.effects).toEqual([]);
	});

	it("sendWhilePreReady on empty slot → hold + acquire", () => {
		const r = queueOrchestrationReducer(EMPTY, {
			type: "sendWhilePreReady",
			message: MSG,
		});
		expect(r.state.pending).toBe(MSG);
		expect(r.effects).toEqual([{ kind: "acquire" }]);
	});

	it("queue-of-one: a second send while full is a no-op (no overwrite)", () => {
		for (const type of ["sendWhileStreaming", "sendWhilePreReady"] as const) {
			const r = queueOrchestrationReducer(FULL, { type, message: MSG2 });
			expect(r.state.pending).toBe(MSG); // original preserved
			expect(r.effects).toEqual([]);
		}
	});
});

describe("queueOrchestrationReducer — turnEnded (the Q4 flush)", () => {
	it("normal turn end with pending → flush (clear then raw dispatch of the held msg)", () => {
		const r = queueOrchestrationReducer(FULL, {
			type: "turnEnded",
			reported: true,
			outcome: "endTurn",
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([
			{ kind: "clearComposer" },
			{ kind: "flushDispatch", message: MSG },
		]);
	});

	// I204 (Decision 5 amended): error/cancel never auto-sends, and releases
	// the slot so the text becomes an editable draft (composer not cleared).
	// Previously these asserted a hold, which stranded the composer locked.
	it("error → degrade to draft (slot released, no clear, no send)", () => {
		const r = queueOrchestrationReducer(FULL, {
			type: "turnEnded",
			reported: true,
			outcome: "failed",
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([]);
	});

	it("cancel → degrade to draft (slot released, no clear, no send)", () => {
		const r = queueOrchestrationReducer(FULL, {
			type: "turnEnded",
			reported: false,
			outcome: "endTurn",
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([]);
	});

	it("no pending → no-op", () => {
		const r = queueOrchestrationReducer(EMPTY, {
			type: "turnEnded",
			reported: true,
			outcome: "endTurn",
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([]);
	});
});

describe("queueOrchestrationReducer — acquisitionComplete / Failed", () => {
	it("pending (pre-ready hold) + sessionId committed → flush", () => {
		const held = queueOrchestrationReducer(EMPTY, {
			type: "sendWhilePreReady",
			message: MSG,
		}).state;
		const r = queueOrchestrationReducer(held, {
			type: "acquisitionComplete",
			hasSessionId: true,
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([
			{ kind: "clearComposer" },
			{ kind: "flushDispatch", message: MSG },
		]);
	});

	it("pending but sessionId NOT yet committed → hold (I69 guard)", () => {
		const held = queueOrchestrationReducer(EMPTY, {
			type: "sendWhilePreReady",
			message: MSG,
		}).state;
		const r = queueOrchestrationReducer(held, {
			type: "acquisitionComplete",
			hasSessionId: false,
		});
		expect(r.state.pending).toBe(MSG);
		expect(r.effects).toEqual([]);
	});

	// [[Agent Console Quick Prompt Agent and Mode]] T07: the tab's first
	// session doesn't offer the quick prompt's mode → never send it in the
	// wrong mode. Release the slot and keep the composer text (Edit semantics).
	it("pending + mode request unmet → release to the composer, no send", () => {
		const held = queueOrchestrationReducer(EMPTY, {
			type: "sendWhilePreReady",
			message: MSG,
		}).state;
		const r = queueOrchestrationReducer(held, {
			type: "acquisitionComplete",
			hasSessionId: true,
			modeUnmet: true,
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([]);
	});

	it("mode request met (or none) → flushes as before", () => {
		const held = queueOrchestrationReducer(EMPTY, {
			type: "sendWhilePreReady",
			message: MSG,
		}).state;
		const r = queueOrchestrationReducer(held, {
			type: "acquisitionComplete",
			hasSessionId: true,
			modeUnmet: false,
		});
		expect(r.effects).toEqual([
			{ kind: "clearComposer" },
			{ kind: "flushDispatch", message: MSG },
		]);
	});

	it("mode request unmet but sessionId not committed → still holds (I69)", () => {
		const held = queueOrchestrationReducer(EMPTY, {
			type: "sendWhilePreReady",
			message: MSG,
		}).state;
		const r = queueOrchestrationReducer(held, {
			type: "acquisitionComplete",
			hasSessionId: false,
			modeUnmet: true,
		});
		expect(r.state.pending).toBe(MSG);
		expect(r.effects).toEqual([]);
	});

	it("no pending → no-op", () => {
		const r = queueOrchestrationReducer(EMPTY, {
			type: "acquisitionComplete",
			hasSessionId: true,
		});
		expect(r.effects).toEqual([]);
	});

	it("acquisitionFailed → hold (composer keeps text, user retries)", () => {
		const r = queueOrchestrationReducer(FULL, { type: "acquisitionFailed" });
		expect(r.state.pending).toBe(MSG);
		expect(r.effects).toEqual([]);
	});

	// I110: a message held during a live turn (sendWhileStreaming) must flush
	// ONLY on turnEnded. A stray/late acquisitionComplete mid-stream must NOT
	// flush it — doing so inserts the queued message into the middle of the
	// running turn, splitting the reply (broken code fence, leftover fragment,
	// <title> pushed off the head and leaked). Models the studio trace.
	it("I110: a streaming-hold is NOT flushed by a stray acquisitionComplete", () => {
		const held = queueOrchestrationReducer(EMPTY, {
			type: "sendWhileStreaming",
			message: MSG,
		}).state;
		const r = queueOrchestrationReducer(held, {
			type: "acquisitionComplete",
			hasSessionId: true,
		});
		expect(r.state.pending).toBe(MSG); // still held
		expect(r.effects).toEqual([]); // no mid-stream flush
	});

	it("I110: a streaming-hold flushes on turnEnded", () => {
		const held = queueOrchestrationReducer(EMPTY, {
			type: "sendWhileStreaming",
			message: MSG,
		}).state;
		const r = queueOrchestrationReducer(held, {
			type: "turnEnded",
			reported: true,
			outcome: "endTurn",
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([
			{ kind: "clearComposer" },
			{ kind: "flushDispatch", message: MSG },
		]);
	});

	it("I110: a pre-ready hold still flushes on acquisitionComplete (no regression)", () => {
		const held = queueOrchestrationReducer(EMPTY, {
			type: "sendWhilePreReady",
			message: MSG,
		}).state;
		const r = queueOrchestrationReducer(held, {
			type: "acquisitionComplete",
			hasSessionId: true,
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([
			{ kind: "clearComposer" },
			{ kind: "flushDispatch", message: MSG },
		]);
	});
});

describe("queueOrchestrationReducer — edit / delete", () => {
	it("editQueued → release slot, KEEP composer text", () => {
		const r = queueOrchestrationReducer(FULL, { type: "editQueued" });
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([]); // no clearComposer
	});

	it("deleteQueued → release slot AND clear composer", () => {
		const r = queueOrchestrationReducer(FULL, { type: "deleteQueued" });
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([{ kind: "clearComposer" }]);
	});
});

describe("queueOrchestrationReducer — resume / respawn (cross-agent + restart semantics)", () => {
	it("resume with canResume=true → degrade to draft (interim; flush-on-resume blocked on resume-not-ready)", () => {
		const r = queueOrchestrationReducer(FULL, {
			type: "resume",
			canResume: true,
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([]); // keep composer text, no auto-fire
	});

	it("resume with canResume=false → degrade to draft (agent can't loadSession)", () => {
		const r = queueOrchestrationReducer(FULL, {
			type: "resume",
			canResume: false,
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([]); // keep composer text, no auto-fire
	});

	it("respawn → degrade to preserved draft (no auto-fire into the fresh session)", () => {
		const r = queueOrchestrationReducer(FULL, { type: "respawn" });
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([]);
	});

	it("respawn on empty slot → no-op", () => {
		const r = queueOrchestrationReducer(EMPTY, { type: "respawn" });
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([]);
	});
});

// ============================================================================
// The Q4 guard — reproduce-first: a flush must dispatch RAW, by construction
// ============================================================================

describe("Q4 guard — flush is raw-by-construction, independent of any busy snapshot", () => {
	it("turnEnded flushes via flushDispatch (the reducer never reads lazySession.state)", () => {
		// Q4 was: the turn-end flush read a stale `busy` snapshot and routed
		// through the re-enqueuing wrapper → orphan. Here `turnEnded` is its own
		// event carrying only {reported,outcome}; there is NO session-state
		// input to be stale. The flush is emitted purely from the slot + turn
		// outcome, so the racy field can't change the decision.
		const r = queueOrchestrationReducer(FULL, {
			type: "turnEnded",
			reported: true,
			outcome: "endTurn",
		});
		const flushEffects = r.effects.filter((e) => e.kind === "flushDispatch");
		expect(flushEffects).toHaveLength(1);
		expect(flushEffects[0]).toEqual({ kind: "flushDispatch", message: MSG });
	});

	it("the flushDispatch effect carries ONLY a message — no dispatch-function/raw-vs-wrapper field", () => {
		// Structural guard: the effect cannot encode a wrapper choice, so the
		// adapter can only ever map it to the raw send. This is what closes the
		// wiring blind spot (re-wiring the wrapper back is impossible).
		const r = queueOrchestrationReducer(FULL, {
			type: "turnEnded",
			reported: true,
			outcome: "endTurn",
		});
		const flush = r.effects.find((e) => e.kind === "flushDispatch") as Extract<
			QueueEffect,
			{ kind: "flushDispatch" }
		>;
		expect(Object.keys(flush).sort()).toEqual(["kind", "message"]);
	});
});

// ============================================================================
// #81 mid-stream steering — hold-flagged, cancel, flush-despite-cancel
// ============================================================================

describe("queueOrchestrationReducer — steerWhileStreaming (#81)", () => {
	it("empty slot → hold flagged `steering` + emit cancelTurn (no flush yet)", () => {
		const r = queueOrchestrationReducer(EMPTY, {
			type: "steerWhileStreaming",
			message: MSG,
		});
		expect(r.state.pending).toBe(MSG);
		expect(r.state.steering).toBe(true);
		expect(r.effects).toEqual([{ kind: "cancelTurn" }]);
	});

	it("queue-of-one: a steer while a message is already held is a no-op", () => {
		const r = queueOrchestrationReducer(FULL, {
			type: "steerWhileStreaming",
			message: MSG2,
		});
		expect(r.state.pending).toBe(MSG); // original preserved
		expect(r.effects).toEqual([]);
	});

	it("turnEnded HOLDS a steer-held message (flush deferred to steerCancelSettled)", () => {
		// The turn-end edge fires mid-cancel (optimistic isSending=false), before
		// cancelOperation's clearPendingUpdates cleanup. Flushing there would let
		// cleanup clobber the redirect turn's isSending → no animation/Stop
		// (I165). So a steer holds here and flushes on steerCancelSettled.
		const held = queueOrchestrationReducer(EMPTY, {
			type: "steerWhileStreaming",
			message: MSG,
		}).state;
		for (const [hadError, wasCancelled] of [
			[false, false],
			[false, true],
			[true, false],
		] as const) {
			const r = queueOrchestrationReducer(held, {
				type: "turnEnded",
				reported: !wasCancelled,
				outcome: hadError ? "failed" : "endTurn",
			});
			expect(r.state.pending).toBe(MSG); // still held
			expect(r.state.steering).toBe(true);
			expect(r.effects).toEqual([]); // no flush
		}
	});

	it("steerCancelSettled flushes the steer-held message (after the cancel settles)", () => {
		const held = queueOrchestrationReducer(EMPTY, {
			type: "steerWhileStreaming",
			message: MSG,
		}).state;
		const r = queueOrchestrationReducer(held, {
			type: "steerCancelSettled",
		});
		expect(r.state.pending).toBeNull();
		expect(r.state.steering).toBeUndefined(); // flag cleared with the slot
		expect(r.effects).toEqual([
			{ kind: "clearComposer" },
			{ kind: "flushDispatch", message: MSG },
		]);
	});

	it("steerCancelSettled on an empty slot is a no-op", () => {
		const r = queueOrchestrationReducer(EMPTY, {
			type: "steerCancelSettled",
		});
		expect(r.state.pending).toBeNull();
		expect(r.effects).toEqual([]);
	});

	it("steerCancelSettled does NOT flush a plain (non-steer) queued message", () => {
		const r = queueOrchestrationReducer(FULL, {
			type: "steerCancelSettled",
		});
		expect(r.state.pending).toBe(MSG); // untouched (not a steer)
		expect(r.effects).toEqual([]);
	});

	it("contrast: a NON-steer hold degrades to a draft on cancel (I204), not flushed", () => {
		const r = queueOrchestrationReducer(FULL, {
			type: "turnEnded",
			reported: false,
			outcome: "endTurn",
		});
		expect(r.state.pending).toBeNull(); // released as a draft, not flushed
		expect(r.effects).toEqual([]);
	});

	it("a steer hold is NOT flushed by acquisitionComplete (steer flushes only on turnEnded)", () => {
		const held = queueOrchestrationReducer(EMPTY, {
			type: "steerWhileStreaming",
			message: MSG,
		}).state;
		const r = queueOrchestrationReducer(held, {
			type: "acquisitionComplete",
			hasSessionId: true,
		});
		expect(r.state.pending).toBe(MSG); // still held (awaitingAcquire is false)
		expect(r.effects).toEqual([]);
	});
});

// ============================================================================
// Property tests (fast-check) — totality, single-slot, ordering, no-orphan
// ============================================================================

const msgArb: fc.Arbitrary<QueuedMessage> = fc.record({
	content: fc.string(),
	attachments: fc.option(fc.constant([]), { nil: undefined }),
});

const stateArb: fc.Arbitrary<QueueOrchestrationState> = fc.oneof(
	fc.constant<QueueOrchestrationState>({ pending: null }),
	msgArb.map((m) => ({ pending: m })),
);

const eventArb: fc.Arbitrary<QueueEvent> = fc.oneof(
	msgArb.map((m) => ({ type: "sendWhileReady" as const, message: m })),
	msgArb.map((m) => ({ type: "sendWhileStreaming" as const, message: m })),
	msgArb.map((m) => ({ type: "steerWhileStreaming" as const, message: m })),
	msgArb.map((m) => ({ type: "sendWhilePreReady" as const, message: m })),
	fc.record({ hadError: fc.boolean(), wasCancelled: fc.boolean() }).map((c) => ({
		type: "turnEnded" as const,
		reported: !c.wasCancelled,
		outcome: c.hadError ? ("failed" as const) : ("endTurn" as const),
	})),
	fc.constant({ type: "steerCancelSettled" as const }),
	fc.boolean().map((b) => ({ type: "acquisitionComplete" as const, hasSessionId: b })),
	fc.constant({ type: "acquisitionFailed" as const }),
	fc.constant({ type: "editQueued" as const }),
	fc.constant({ type: "deleteQueued" as const }),
	fc.boolean().map((b) => ({ type: "resume" as const, canResume: b })),
	fc.constant({ type: "respawn" as const }),
);

const KNOWN_EFFECT_KINDS = new Set([
	"acquire",
	"flushDispatch",
	"clearComposer",
	"cancelTurn",
]);

describe("queueOrchestrationReducer — properties", () => {
	it("totality: every (state, event) → a valid result; never throws", () => {
		fc.assert(
			fc.property(stateArb, eventArb, (state, event) => {
				const r = queueOrchestrationReducer(state, event);
				expect(r.state.pending === null || typeof r.state.pending === "object").toBe(
					true,
				);
				expect(Array.isArray(r.effects)).toBe(true);
				for (const e of r.effects) {
					expect(KNOWN_EFFECT_KINDS.has(e.kind)).toBe(true);
				}
			}),
		);
	});

	it("single-slot invariant: pending is always a single message or null (never overwritten while full)", () => {
		fc.assert(
			fc.property(msgArb, eventArb, (held, event) => {
				const r = queueOrchestrationReducer({ pending: held }, event);
				// A send/steer event must never replace the held message.
				if (
					event.type.startsWith("sendWhile") ||
					event.type === "steerWhileStreaming"
				) {
					expect(r.state.pending).toBe(held);
				}
				// pending is never anything other than null or a QueuedMessage.
				expect(
					r.state.pending === null ||
						typeof (r.state.pending as QueuedMessage).content === "string",
				).toBe(true);
			}),
		);
	});

	it("flush ordering: any flushDispatch is immediately preceded by clearComposer", () => {
		fc.assert(
			fc.property(stateArb, eventArb, (state, event) => {
				const r = queueOrchestrationReducer(state, event);
				const i = r.effects.findIndex((e) => e.kind === "flushDispatch");
				if (i >= 0) {
					expect(i).toBeGreaterThan(0);
					expect(r.effects[i - 1].kind).toBe("clearComposer");
				}
			}),
		);
	});

	it("no-orphan: a flush from turnEnded/acquisitionComplete dispatches exactly the consumed slot and empties it", () => {
		fc.assert(
			fc.property(msgArb, (held) => {
				// I110: each flush trigger matches its hold type — turnEnded
				// flushes a streaming-hold (awaitingAcquire false); acquisitionComplete
				// flushes a pre-ready hold (awaitingAcquire true).
				const cases: Array<[QueueOrchestrationState, QueueEvent]> = [
					[
						{ pending: held, awaitingAcquire: false },
						{ type: "turnEnded", reported: true, outcome: "endTurn" },
					],
					[
						{ pending: held, awaitingAcquire: true },
						{ type: "acquisitionComplete", hasSessionId: true },
					],
				];
				for (const [state, event] of cases) {
					const r = queueOrchestrationReducer(state, event);
					const flush = r.effects.find((e) => e.kind === "flushDispatch") as
						| Extract<QueueEffect, { kind: "flushDispatch" }>
						| undefined;
					expect(flush?.message).toBe(held);
					expect(r.state.pending).toBeNull();
				}
			}),
		);
	});

	it("isQueued selector tracks pending", () => {
		expect(isQueued(initialQueueState)).toBe(false);
		expect(isQueued({ pending: MSG })).toBe(true);
	});
});

// I319: the queued message carries the attachments it was queued with — the
// composer's strip is cleared before the flush, so anything attached after
// queueing would be lost. The attach intake gate relies on this contract.
describe("queueOrchestrationReducer — queued attachments (I319)", () => {
	it("a queued message flushes with exactly its own attachments, after clearComposer", () => {
		const withFiles: QueuedMessage = {
			content: "look at these",
			attachments: [
				{ id: "a", kind: "file", name: "a.txt", path: "/a.txt", mimeType: "text/plain", size: 1 },
				{ id: "b", kind: "image", mimeType: "image/png", data: "AAAA" },
			],
		};
		const queued = queueOrchestrationReducer(EMPTY, {
			type: "sendWhileStreaming",
			message: withFiles,
		});
		const flushed = queueOrchestrationReducer(queued.state, {
			type: "turnEnded",
			reported: true,
			outcome: "endTurn",
		});
		expect(flushed.effects).toEqual([
			{ kind: "clearComposer" },
			{ kind: "flushDispatch", message: withFiles },
		]);
	});
});
