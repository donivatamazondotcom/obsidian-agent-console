/**
 * [[Claude Code Helpers]] §2, U1–U4 and U25: the ACP adapter's recorder.
 */
import { describe, expect, it } from "vitest";
import {
	EMPTY_HELPER_REGISTRY,
	helperTraitsOf,
	isLinked,
	isValidTraitSet,
	linkHelper,
	KIRO_V3_TRAITS,
	type HelperRegistry,
} from "../helper-sessions";
import {
	ACP_CHILD_TRAITS,
	acpChildrenOf,
	applySubagentUpdate,
	setSameFolder,
	unlinkAcpChildren,
	type SubagentUpdateFacts,
} from "../subagent-sessions";

const P = "parent";
const C = "child";

function apply(
	reg: HelperRegistry,
	u: Omit<SubagentUpdateFacts, "sessionId"> & { sessionId?: string },
	now = 1000,
	replaying = false,
) {
	return applySubagentUpdate(reg, P, { sessionId: C, ...u }, now, { replaying });
}

describe("U25 ACP_CHILD_TRAITS", () => {
	it("is mirror, no prompts, approvals in the parent, calls in the parent, not revivable", () => {
		expect(ACP_CHILD_TRAITS).toEqual({
			transcript: "mirror",
			acceptsPrompts: false,
			approvals: "parent",
			callsInParent: true,
			canCancel: false,
			revivable: false,
		});
		expect(isValidTraitSet(ACP_CHILD_TRAITS)).toBe(true);
	});

	it("an announcement links with the ACP traits and source acp", () => {
		const r = apply(EMPTY_HELPER_REGISTRY, { title: "Count files", state: { state: "running" } });
		expect(r.linkedNow).toBe(true);
		expect(isLinked(r.registry, C)).toBe(true);
		expect(r.registry.sessions[C].source).toBe("acp");
		expect(helperTraitsOf(r.registry, C)).toMatchObject({
			transcript: "mirror",
			acceptsPrompts: false,
			approvals: "parent",
			callsInParent: true,
			revivable: false,
		});
	});
});

describe("U1 applySubagentUpdate fields", () => {
	it("announcement sets title, role and canCancel", () => {
		const r = apply(EMPTY_HELPER_REGISTRY, {
			title: "Count files",
			description: "general-purpose",
			capabilities: { cancel: {} },
			state: { state: "running" },
		});
		const s = r.registry.sessions[C];
		expect(s.title).toBe("Count files");
		expect(s.role).toBe("general-purpose");
		expect(s.canCancel).toBe(true);
		expect(s.observed).toBeUndefined();
		expect(s.parentSessionId).toBe(P);
	});

	it("a first sight with no state and no capabilities is State unknown with no Stop", () => {
		const s = apply(EMPTY_HELPER_REGISTRY, { title: "Restored" }).registry.sessions[C];
		expect(s.observed).toBe("unknown");
		expect(s.canCancel).toBe(false);
		expect(s.currentTurnId).toBeNull();
	});

	it("capabilities: omitted keeps, null and {} clear, non-null cancel sets", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, { capabilities: { cancel: {} }, state: { state: "running" } }).registry;
		reg = apply(reg, { title: "x" }).registry;
		expect(reg.sessions[C].canCancel).toBe(true);
		expect(apply(reg, { capabilities: null }).registry.sessions[C].canCancel).toBe(false);
		expect(apply(reg, { capabilities: {} }).registry.sessions[C].canCancel).toBe(false);
		expect(apply(reg, { capabilities: { cancel: null } }).registry.sessions[C].canCancel).toBe(false);
	});

	it("probe-10 sequence {} → {cancel:{}} → {cancel:null} gives false, true, false; announce then running gives unknown then working", () => {
		let r = apply(EMPTY_HELPER_REGISTRY, { title: "One", capabilities: {} });
		expect(r.registry.sessions[C].canCancel).toBe(false);
		expect(r.registry.sessions[C].observed).toBe("unknown");
		r = apply(r.registry, { state: { state: "running" } });
		expect(r.registry.sessions[C].observed).toBeUndefined();
		expect(r.registry.sessions[C].currentTurnId).not.toBeNull();
		r = apply(r.registry, { capabilities: { cancel: {} } });
		expect(r.registry.sessions[C].canCancel).toBe(true);
		r = apply(r.registry, { capabilities: { cancel: null } });
		expect(r.registry.sessions[C].canCancel).toBe(false);
		// Still running: Stop hidden by canCancel alone.
		expect(r.registry.sessions[C].currentTurnId).not.toBeNull();
	});

	it("title and description: null clears, omitted keeps", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, { title: "T", description: "D" }).registry;
		reg = apply(reg, {}).registry;
		expect(reg.sessions[C].title).toBe("T");
		expect(reg.sessions[C].role).toBe("D");
		reg = apply(reg, { title: null, description: null }).registry;
		expect(reg.sessions[C].title).toBeUndefined();
		expect(reg.sessions[C].role).toBeUndefined();
	});
});

describe("U2 state transitions", () => {
	it("running → requires_action → running → idle end_turn", () => {
		let r = apply(EMPTY_HELPER_REGISTRY, { state: { state: "running" } }, 100);
		const turn = r.registry.sessions[C].currentTurnId;
		expect(turn).toBe("acp:1");
		expect(r.registry.sessions[C].turnStartedAt).toBe(100);
		r = apply(r.registry, { state: { state: "requires_action" } }, 200);
		expect(r.registry.sessions[C].currentTurnId).toBe(turn);
		expect(r.registry.sessions[C].openInteractions).toEqual(["acp:requires_action"]);
		r = apply(r.registry, { state: { state: "running" } }, 300);
		expect(r.registry.sessions[C].openInteractions).toEqual([]);
		expect(r.registry.sessions[C].turnStartedAt).toBe(100);
		r = apply(r.registry, { state: { state: "idle", stopReason: "end_turn" } }, 400);
		const s = r.registry.sessions[C];
		expect(s.currentTurnId).toBeNull();
		expect(s.openInteractions).toEqual([]);
		expect(s.lastTurnEnd).toEqual({ reason: "end_turn", at: 400 });
		expect(r.state).toEqual({ kind: "idle", prevTurnId: turn, stopReason: "end_turn" });
		expect(r.prevTurnId).toBe(turn);
	});

	it.each(["end_turn", "cancelled", "max_tokens", "refusal", "error"])("idle %s records the reason", (reason) => {
		let reg = apply(EMPTY_HELPER_REGISTRY, { state: { state: "running" } }).registry;
		reg = apply(reg, { state: { state: "idle", stopReason: reason } }, 5).registry;
		expect(reg.sessions[C].lastTurnEnd).toEqual({ reason, at: 5 });
	});

	it("idle with no stop reason records idle", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, { state: { state: "running" } }).registry;
		reg = apply(reg, { state: { state: "idle" } }, 7).registry;
		expect(reg.sessions[C].lastTurnEnd).toEqual({ reason: "idle", at: 7 });
	});

	it("unknown → idle clears observed; an unrecognized value maps to unknown; null too", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, { state: { state: "running" } }).registry;
		reg = apply(reg, { state: { state: "unknown" } }).registry;
		expect(reg.sessions[C].observed).toBe("unknown");
		expect(reg.sessions[C].currentTurnId).toBeNull();
		reg = apply(reg, { state: { state: "idle", stopReason: "end_turn" } }).registry;
		expect(reg.sessions[C].observed).toBeUndefined();
		reg = apply(reg, { state: { state: "frobnicating" } }).registry;
		expect(reg.sessions[C].observed).toBe("unknown");
		reg = apply(reg, { state: { state: "running" } }).registry;
		reg = apply(reg, { state: null }).registry;
		expect(reg.sessions[C].observed).toBe("unknown");
	});

	it("a later running after idle starts a new turn ID", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, { state: { state: "running" } }).registry;
		reg = apply(reg, { state: { state: "idle", stopReason: "end_turn" } }).registry;
		const r = apply(reg, { state: { state: "running" } });
		expect(r.registry.sessions[C].currentTurnId).toBe("acp:2");
		expect(r.state).toMatchObject({ kind: "running", startedNew: true });
	});
});

describe("U3 replay", () => {
	it("replayed running and cancel set neither state nor canCancel; a post-response update does", () => {
		let r = apply(
			EMPTY_HELPER_REGISTRY,
			{ title: "A", description: "general-purpose", capabilities: { cancel: {} }, state: { state: "running" } },
			1,
			true,
		);
		let s = r.registry.sessions[C];
		expect(s.title).toBe("A");
		expect(s.role).toBe("general-purpose");
		expect(s.canCancel).toBe(false);
		expect(s.observed).toBe("unknown");
		expect(s.currentTurnId).toBeNull();
		expect(r.state.kind).toBe("none");
		r = apply(r.registry, { state: { state: "idle", stopReason: "end_turn" } }, 2);
		s = r.registry.sessions[C];
		expect(s.observed).toBeUndefined();
		expect(s.lastTurnEnd).toEqual({ reason: "end_turn", at: 2 });
	});
});

describe("unlinkAcpChildren", () => {
	it("removes a parent's acp children with their nested children, and leaves Kiro helpers", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, { state: { state: "running" } }).registry;
		reg = applySubagentUpdate(reg, C, { sessionId: "grandchild" }, 1, { replaying: false }).registry;
		reg = linkHelper(reg, "kiro-helper", P, 1, KIRO_V3_TRAITS);
		expect(acpChildrenOf(reg, P).sort()).toEqual([C, "grandchild"].sort());
		const { registry, removed } = unlinkAcpChildren(reg, P);
		expect(removed.sort()).toEqual([C, "grandchild"].sort());
		expect(isLinked(registry, C)).toBe(false);
		expect(isLinked(registry, "grandchild")).toBe(false);
		expect(isLinked(registry, "kiro-helper")).toBe(true);
	});

	it("returns the registry unchanged with no children", () => {
		const reg = linkHelper(EMPTY_HELPER_REGISTRY, "kiro-helper", P, 1, KIRO_V3_TRAITS);
		expect(unlinkAcpChildren(reg, P).registry).toBe(reg);
	});
});

describe("U4 nested child", () => {
	it("a child of a child links to its own parent", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, { state: { state: "running" } }).registry;
		reg = applySubagentUpdate(reg, C, { sessionId: "g", title: "G" }, 1, { replaying: false }).registry;
		expect(reg.sessions.g.parentSessionId).toBe(C);
	});
});

describe("cwd and setSameFolder (sub-agent tabs R17, pure half)", () => {
	it("a link with a string cwd asks for resolution and starts same-folder true", () => {
		const r = apply(EMPTY_HELPER_REGISTRY, { cwd: "/a" });
		expect(r.resolveCwd).toBe("/a");
		expect(r.registry.sessions[C].sameFolder).toBe(true);
	});

	it("drops a stale result (A then B, A's false lands last)", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, { cwd: "/a" }).registry;
		reg = apply(reg, { cwd: "/b" }).registry;
		reg = setSameFolder(reg, C, "/b", true);
		reg = setSameFolder(reg, C, "/a", false);
		expect(reg.sessions[C].sameFolder).toBe(true);
	});

	it("a result after cwd null is dropped; after unlink no entry is created", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, { cwd: "/a" }).registry;
		reg = apply(reg, { cwd: null }).registry;
		expect(apply(reg, {}).registry.sessions[C].sameFolder).toBe(true);
		expect(setSameFolder(reg, C, "/a", false).sessions[C].sameFolder).toBe(true);
		const gone = unlinkAcpChildren(reg, P).registry;
		expect(setSameFolder(gone, C, "/a", false).sessions[C]).toBeUndefined();
	});

	it("a relink with the same cwd resolves again", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, { cwd: "/a" }).registry;
		reg = setSameFolder(reg, C, "/a", false);
		reg = unlinkAcpChildren(reg, P).registry;
		const r = apply(reg, { cwd: "/a" });
		expect(r.resolveCwd).toBe("/a");
		expect(r.registry.sessions[C].sameFolder).toBe(true);
	});
});
