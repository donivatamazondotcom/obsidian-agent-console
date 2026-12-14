import { describe, expect, it } from "vitest";
import {
	INITIAL_ENGINE_TURN_STATE,
	isEngineTurnLive,
	reduceEngineTurn,
	type EngineTurnEffect,
	type EngineTurnInput,
	type EngineTurnState,
} from "../engine-turn";

/** Run inputs in order; return final state and every effect. */
function run(
	inputs: EngineTurnInput[],
	from: EngineTurnState = INITIAL_ENGINE_TURN_STATE,
): { state: EngineTurnState; effects: EngineTurnEffect[] } {
	let state = from;
	const effects: EngineTurnEffect[] = [];
	for (const i of inputs) {
		const r = reduceEngineTurn(state, i);
		state = r.state;
		effects.push(...r.effects);
	}
	return { state, effects };
}
const ts = (turnId: string): EngineTurnInput => ({ kind: "turn_start", turnId });
const te = (turnId: string): EngineTurnInput => ({ kind: "turn_end", turnId });
const P0: EngineTurnInput = { kind: "prompt_start" };
const P1: EngineTurnInput = { kind: "prompt_settle" };

describe("engine-turn resolver (Agent-Spawned Sessions §3, T12/T13)", () => {
	it("a turn_start with no prompt outstanding starts one synthetic turn; its turn_end ends and settles it", () => {
		const r = run([ts("A"), te("A")]);
		expect(r.effects).toEqual([
			{ kind: "start", turnId: "A" },
			{ kind: "end", turnId: "A", cause: "turn_end" },
			{ kind: "settle", turnId: "A" },
		]);
		expect(r.state).toEqual(INITIAL_ENGINE_TURN_STATE);
	});

	it("a prompted turn never starts a synthetic turn (its turn_end precedes the response)", () => {
		const r = run([P0, ts("P"), te("P"), P1]);
		expect(r.effects).toEqual([]);
		expect(r.state.open).toEqual([]);
	});

	it("T11 race: wake start, its cancelled end, then the prompt's own turn — all inside the window, nothing starts", () => {
		const r = run([P0, ts("W"), te("W"), ts("P"), te("P"), P1]);
		expect(r.effects).toEqual([]);
	});

	it("trace5-B: a wake that starts and ends inside the prompt window starts nothing", () => {
		const r = run([P0, ts("P"), te("P"), ts("W"), te("W"), P1]);
		expect(r.effects).toEqual([]);
	});

	it("a turnId still open when the prompt settles is an engine-started turn", () => {
		const r = run([P0, ts("P"), te("P"), ts("W"), P1]);
		expect(r.effects).toEqual([{ kind: "start", turnId: "W" }]);
		expect(isEngineTurnLive(r.state)).toBe(true);
	});

	it("a failed send settles its request, so a later wake is still detected", () => {
		const r = run([P0, P1, ts("W")]);
		expect(r.effects).toEqual([{ kind: "start", turnId: "W" }]);
	});

	it("a turn_end for another turnId ends nothing; a repeat turn_start changes nothing", () => {
		const r = run([ts("A"), ts("A"), te("Z")]);
		expect(r.effects).toEqual([{ kind: "start", turnId: "A" }]);
		expect(r.state.live?.turnId).toBe("A");
	});

	it("a new turnId while one is live ends and settles the live one, then starts the new one", () => {
		const r = run([ts("A"), ts("B")]);
		expect(r.effects).toEqual([
			{ kind: "start", turnId: "A" },
			{ kind: "end", turnId: "A", cause: "superseded" },
			{ kind: "settle", turnId: "A" },
			{ kind: "start", turnId: "B" },
		]);
		expect(r.state.open).toEqual(["B"]);
	});

	it("markers replayed during a load start nothing, and the load clears the open set", () => {
		const r = run([{ kind: "load_start" }, ts("H"), te("H"), ts("H2"), { kind: "load_settle" }]);
		expect(r.effects).toEqual([]);
		expect(r.state.open).toEqual([]);
		// a restored session woken later still gets an anchor
		expect(run([ts("W")], r.state).effects).toEqual([{ kind: "start", turnId: "W" }]);
	});

	it("rule 2 exception: a live synthetic turn's own turn_end ends it while a prompt is outstanding", () => {
		const r = run([ts("W"), P0, te("W")]);
		expect(r.effects).toEqual([
			{ kind: "start", turnId: "W" },
			{ kind: "end", turnId: "W", cause: "turn_end" },
			{ kind: "settle", turnId: "W" },
		]);
	});

	it("Stop ends the UI at once but settles only on the matching cancelled turn_end (I203 gate)", () => {
		const afterStop = run([ts("W"), { kind: "stop" }]);
		expect(afterStop.effects).toEqual([
			{ kind: "start", turnId: "W" },
			{ kind: "end", turnId: "W", cause: "stop" },
		]);
		expect(isEngineTurnLive(afterStop.state)).toBe(false);
		const settled = run([te("W")], afterStop.state);
		expect(settled.effects).toEqual([{ kind: "settle", turnId: "W" }]);
	});

	it("after Stop, a new turnId releases the gate (settles the stopped turn)", () => {
		const r = run([ts("W"), { kind: "stop" }, ts("X")]);
		expect(r.effects.slice(2)).toEqual([
			{ kind: "settle", turnId: "W" },
			{ kind: "start", turnId: "X" },
		]);
	});

	it.each(["teardown"] as const)("%s during a synthetic turn ends and settles it", (kind) => {
		const r = run([ts("W"), { kind, cause: "exited" }]);
		expect(r.effects.slice(1)).toEqual([
			{ kind: "end", turnId: "W", cause: "teardown", teardownCause: "exited" },
			{ kind: "settle", turnId: "W" },
		]);
		expect(r.state).toEqual(INITIAL_ENGINE_TURN_STATE);
	});

	it("Stop with no live turn does nothing", () => {
		expect(run([{ kind: "stop" }]).effects).toEqual([]);
	});
});
