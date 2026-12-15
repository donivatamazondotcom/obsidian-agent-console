import { describe, expect, it } from "vitest";
import {
	INITIAL_CARD_VIEW,
	resolveFirstRunCard,
	settlePending,
	type FirstRunAgent,
	type FirstRunCard,
	type FirstRunCardInput,
	type FirstRunFacts,
	type SetupEntry,
} from "../first-run-card";

const AGENTS: FirstRunAgent[] = [
	{ id: "claude-code-acp", displayName: "Claude Code", builtIn: true, npmPackage: "@agentclientprotocol/claude-agent-acp", cliProbe: "claude", command: "claude-agent-acp" },
	{ id: "codex-acp", displayName: "Codex", builtIn: true, npmPackage: "@agentclientprotocol/codex-acp", cliProbe: "codex", command: "codex-acp" },
	{ id: "gemini-cli", displayName: "Gemini CLI", builtIn: true, npmPackage: "@google/gemini-cli", command: "gemini" },
	{ id: "kiro-cli", displayName: "Kiro CLI", builtIn: true, npmPackage: null, command: "kiro-cli" },
	{ id: "opencode-acp", displayName: "OpenCode", builtIn: true, npmPackage: null, command: "opencode" },
	{ id: "antigravity-acp", displayName: "Antigravity CLI", builtIn: true, npmPackage: null, command: "agy" },
	{ id: "custom-agent", displayName: "My Agent", builtIn: false, npmPackage: null, command: "/opt/my-agent" },
];

function facts(p: Partial<{
	epoch: number;
	ready: string[] | null;
	cliOnly: string[];
	nodeAvailable: boolean;
	pathMissing: [string, { configured: string; defaultResolves: boolean }][];
	rest: false;
}> = {}): FirstRunFacts {
	return {
		epoch: p.epoch ?? 1,
		ready: p.ready === null ? null : new Set(p.ready ?? []),
		rest: p.rest === false
			? null
			: {
					cliOnly: new Set(p.cliOnly ?? []),
					nodeAvailable: p.nodeAvailable ?? true,
					pathMissing: new Map(p.pathMissing ?? []),
				},
	};
}

function input(p: Partial<FirstRunCardInput> = {}): FirstRunCardInput {
	return {
		agents: AGENTS,
		targetAgentId: "claude-code-acp",
		defaultAgentId: "claude-code-acp",
		surface: "tab",
		messageCount: 0,
		sessionReachedReady: false,
		facts: facts(),
		factsStale: false,
		setups: new Map(),
		view: INITIAL_CARD_VIEW,
		...p,
	};
}

function card(p: Partial<FirstRunCardInput> = {}): FirstRunCard {
	const c = resolveFirstRunCard(input(p));
	if (!c) throw new Error("expected a card");
	return c;
}

const linkKinds = (c: FirstRunCard) => c.links.map((l) => l.action.kind);

describe("resolveFirstRunCard – visibility (T2, T2b, T2d, T2f)", () => {
	it("row 1: no card when the target is found", () => {
		expect(resolveFirstRunCard(input({ facts: facts({ ready: ["claude-code-acp"] }) }))).toBeNull();
	});
	it("no card for a custom agent target, even when it isn't found", () => {
		expect(resolveFirstRunCard(input({ targetAgentId: "custom-agent" }))).toBeNull();
	});
	it("no card on a cold store (no facts) or before ready answers", () => {
		expect(resolveFirstRunCard(input({ facts: null }))).toBeNull();
		expect(resolveFirstRunCard(input({ facts: facts({ ready: null }) }))).toBeNull();
	});
	it("no card once the chat has messages", () => {
		expect(resolveFirstRunCard(input({ messageCount: 1 }))).toBeNull();
	});
	it("no card once this tab's session reached ready (a measured start beats detection)", () => {
		expect(resolveFirstRunCard(input({ sessionReachedReady: true }))).toBeNull();
	});
	it("the landing ignores session state and shows a card for the default", () => {
		const c = card({ surface: "landing", sessionReachedReady: true });
		expect(c.agentId).toBe("claude-code-acp");
	});
});

describe("resolveFirstRunCard – rows and precedence (T2, T2c)", () => {
	it("row 2: another found agent; the title names the target, the button the found agent", () => {
		const c = card({ facts: facts({ ready: ["kiro-cli"] }) });
		expect(c.row).toBe("2");
		expect(c.title).toEqual({ key: "firstRun.notSetUp.title", params: { target: "Claude Code" } });
		expect(c.body).toEqual({ key: "firstRun.notSetUp.body", params: { agent: "Kiro CLI" } });
		expect(c.primary?.action).toEqual({ kind: "chat", agentId: "kiro-cli" });
		expect(linkKinds(c)).toEqual(["set-up-target", "use-another-agent"]);
	});
	it("row 2 prefers the default agent, then first-run priority", () => {
		expect(card({ targetAgentId: "gemini-cli", facts: facts({ ready: ["kiro-cli", "codex-acp"] }), defaultAgentId: "codex-acp" }).primary?.action)
			.toEqual({ kind: "chat", agentId: "codex-acp" });
		expect(card({ facts: facts({ ready: ["codex-acp", "kiro-cli"] }) }).primary?.action)
			.toEqual({ kind: "chat", agentId: "kiro-cli" });
	});
	it("row 2 can offer a found custom agent", () => {
		expect(card({ facts: facts({ ready: ["custom-agent"] }) }).primary?.action).toEqual({ kind: "chat", agentId: "custom-agent" });
	});
	it("row 2 shows while the other facts are still pending", () => {
		expect(card({ facts: facts({ ready: ["kiro-cli"], rest: false }) }).row).toBe("2");
	});
	it("row 2 beats 6a", () => {
		const c = card({ facts: facts({ ready: ["kiro-cli"], pathMissing: [["claude-code-acp", { configured: "/old/claude-agent-acp", defaultResolves: true }]] }) });
		expect(c.row).toBe("2");
	});
	it("6a: configured path missing, default resolves", () => {
		const c = card({ facts: facts({ cliOnly: ["claude-code-acp"], pathMissing: [["claude-code-acp", { configured: "/old/claude-agent-acp", defaultResolves: true }]] }) });
		expect(c.row).toBe("6a");
		expect(c.title).toEqual({ key: "firstRun.pathMissing.title", params: { agent: "Claude Code" } });
		expect(c.body).toEqual({ key: "firstRun.pathMissing.bodyDefault", params: { path: "/old/claude-agent-acp" }, code: ["path"] });
		expect(c.primary?.action).toEqual({ kind: "use-default-command", agentId: "claude-code-acp" });
		expect(linkKinds(c)).toEqual(["open-settings", "use-another-agent"]);
	});
	it("row 3: the target's CLI found without its connector (beats 6b, 4, 5)", () => {
		const c = card({ facts: facts({ cliOnly: ["claude-code-acp"] }) });
		expect(c.row).toBe("3");
		expect(c.body).toEqual({ key: "firstRun.cliFound.body", params: { cli: "claude" }, code: ["cli"] });
		expect(c.primary?.action).toEqual({ kind: "add-connector", agentId: "claude-code-acp", npmPackage: "@agentclientprotocol/claude-agent-acp" });
		expect(linkKinds(c)).toEqual(["copy-command", "try-anyway", "use-another-agent"]);
		expect(c.links[0].action).toEqual({ kind: "copy-command", command: "npm install -g @agentclientprotocol/claude-agent-acp@latest" });
	});
	it("3′: another built-in's CLI found, ahead of row 4 (T2c)", () => {
		const c = card({ facts: facts({ cliOnly: ["codex-acp"], nodeAvailable: true }) });
		expect(c.row).toBe("3'");
		expect(c.agentId).toBe("codex-acp");
		expect(c.title).toEqual({ key: "firstRun.setUp.title", params: { agent: "Codex" } });
		expect(linkKinds(c)).toEqual(["copy-command", "use-another-agent"]);
	});
	it("3′ beats 6b", () => {
		const c = card({ facts: facts({ cliOnly: ["codex-acp"], pathMissing: [["claude-code-acp", { configured: "/x", defaultResolves: false }]] }) });
		expect(c.row).toBe("3'");
	});
	it("6b: path missing, default missing too", () => {
		const c = card({ facts: facts({ pathMissing: [["claude-code-acp", { configured: "/x/claude-agent-acp", defaultResolves: false }]] }) });
		expect(c.row).toBe("6b");
		expect(c.body).toEqual({ key: "firstRun.pathMissing.body", params: { path: "/x/claude-agent-acp" }, code: ["path"] });
		expect(c.primary?.action).toEqual({ kind: "open-settings" });
		expect(linkKinds(c)).toEqual(["redetect", "try-anyway", "use-another-agent"]);
	});
	it("6b beats row 4", () => {
		expect(card({ facts: facts({ nodeAvailable: true, pathMissing: [["claude-code-acp", { configured: "/x", defaultResolves: false }]] }) }).row).toBe("6b");
	});
	it("row 4: nothing found, Node available; installs the target when it is npm-installable", () => {
		const c = card({ targetAgentId: "codex-acp" });
		expect(c.row).toBe("4");
		expect(c.title).toEqual({ key: "firstRun.install.title" });
		expect(c.primary?.action).toEqual({ kind: "install", agentId: "codex-acp", npmPackage: "@agentclientprotocol/codex-acp" });
		expect(linkKinds(c)).toEqual(["copy-command", "try-anyway", "use-another-agent"]);
		expect(c.links[1].label).toEqual({ key: "firstRun.tryAnyway", params: { agent: "Codex" } });
	});
	it("row 4 leads with Claude Code when the target has no npm package", () => {
		const c = card({ targetAgentId: "kiro-cli", defaultAgentId: "kiro-cli" });
		expect(c.row).toBe("4");
		expect(c.agentId).toBe("claude-code-acp");
		// Try anyway still starts the tab's own agent.
		expect(c.links[1].label).toEqual({ key: "firstRun.tryAnyway", params: { agent: "Kiro CLI" } });
	});
	it("row 5: nothing found, no Node; guide for the target when it has no npm package", () => {
		const c = card({ targetAgentId: "opencode-acp", facts: facts({ nodeAvailable: false }) });
		expect(c.row).toBe("5");
		expect(c.primary?.action).toEqual({ kind: "open-guide", agentId: "opencode-acp" });
		expect(linkKinds(c)).toEqual(["redetect", "try-anyway", "use-another-agent"]);
	});
	it("row 5 leads with Kiro CLI when the target is npm-installable", () => {
		const c = card({ facts: facts({ nodeAvailable: false }) });
		expect(c.row).toBe("5");
		expect(c.primary?.action).toEqual({ kind: "open-guide", agentId: "kiro-cli" });
	});
	it("the landing never offers Try anyway", () => {
		expect(linkKinds(card({ surface: "landing", facts: facts({ cliOnly: ["claude-code-acp"] }) }))).toEqual(["copy-command", "use-another-agent"]);
	});
});

describe("resolveFirstRunCard – Checking for agents… (T2b, T2e)", () => {
	it("ready answered without the target and the other facts pending → Checking, no buttons", () => {
		const c = card({ facts: facts({ rest: false }) });
		expect(c.state).toBe("probing");
		expect(c.title).toEqual({ key: "firstRun.checking.title" });
		expect(c.primary).toBeUndefined();
		expect(c.links).toEqual([]);
	});
	it("stale facts while a probe for the current epoch runs → Checking, never the stale path", () => {
		const c = card({ factsStale: true, facts: facts({ pathMissing: [["claude-code-acp", { configured: "/old", defaultResolves: false }]] }) });
		expect(c.state).toBe("probing");
	});
	it("stale facts that would show no card keep showing none", () => {
		expect(resolveFirstRunCard(input({ factsStale: true, facts: facts({ ready: ["claude-code-acp"] }) }))).toBeNull();
	});
});

describe("resolveFirstRunCard – Set up target, chooser, focus (T2)", () => {
	it("Set up <Target> shows the target's own step in place of row 2", () => {
		const c = card({ facts: facts({ ready: ["kiro-cli"], cliOnly: ["claude-code-acp"] }), view: { ...INITIAL_CARD_VIEW, showTargetStep: true } });
		expect(c.row).toBe("3");
		expect(c.title).toEqual({ key: "firstRun.setUp.title", params: { agent: "Claude Code" } });
	});
	it("the target's own step uses 5 (its guide) when it has no npm package, even with Node", () => {
		const c = card({ targetAgentId: "kiro-cli", facts: facts({ ready: ["codex-acp"] }), view: { ...INITIAL_CARD_VIEW, showTargetStep: true } });
		expect(c.row).toBe("5");
		expect(c.primary?.action).toEqual({ kind: "open-guide", agentId: "kiro-cli" });
	});
	it("the chooser lists built-ins plus found custom agents with a fact each", () => {
		const c = card({
			facts: facts({ ready: ["kiro-cli", "custom-agent"], cliOnly: ["codex-acp"], nodeAvailable: true, pathMissing: [["gemini-cli", { configured: "/g", defaultResolves: false }]] }),
			view: { ...INITIAL_CARD_VIEW, choosing: true },
		});
		expect(c.state).toBe("choose");
		const facts_ = Object.fromEntries((c.chooser ?? []).map((r) => [r.agentId, r.fact]));
		expect(facts_["kiro-cli"]).toEqual({ key: "firstRun.fact.found" });
		expect(facts_["custom-agent"]).toEqual({ key: "firstRun.fact.found" });
		expect(facts_["codex-acp"]).toEqual({ key: "firstRun.fact.cliFound", params: { cli: "codex" }, code: ["cli"] });
		expect(facts_["gemini-cli"]).toEqual({ key: "firstRun.fact.pathMissing" });
		expect(facts_["claude-code-acp"]).toEqual({ key: "firstRun.fact.oneStep" });
		expect(facts_["opencode-acp"]).toEqual({ key: "firstRun.fact.website" });
		expect(linkKinds(c)).toEqual(["back"]);
	});
	it("the chooser omits custom agents that aren't found", () => {
		const c = card({ view: { ...INITIAL_CARD_VIEW, choosing: true } });
		expect((c.chooser ?? []).map((r) => r.agentId)).not.toContain("custom-agent");
	});
	it("focusing a found agent offers Chat with it; Back returns", () => {
		const c = card({ facts: facts({ ready: ["kiro-cli"] }), view: { ...INITIAL_CARD_VIEW, focusAgentId: "kiro-cli" } });
		expect(c.state).toBe("focus-found");
		expect(c.body).toEqual({ key: "firstRun.notSetUp.body", params: { agent: "Kiro CLI" } });
		expect(c.primary?.action).toEqual({ kind: "chat", agentId: "kiro-cli" });
		expect(linkKinds(c)).toEqual(["back"]);
	});
	it("focusing an agent that isn't found shows its own step, without Try anyway", () => {
		const c = card({ view: { ...INITIAL_CARD_VIEW, focusAgentId: "codex-acp" } });
		expect(c.agentId).toBe("codex-acp");
		expect(c.row).toBe("4");
		expect(linkKinds(c)).toEqual(["copy-command", "back"]);
	});
});

describe("resolveFirstRunCard – setup entries (T3)", () => {
	const setups = (e: SetupEntry) => new Map([[e.agentId, e]]);
	const cli = facts({ cliOnly: ["claude-code-acp"] });

	it("running: same step, primary disabled with a busy label, no links", () => {
		const c = card({ facts: cli, setups: setups({ agentId: "claude-code-acp", action: "add-connector", phase: "running" }) });
		expect(c.state).toBe("running");
		expect(c.primary).toMatchObject({ busy: true, label: { key: "firstRun.busy.addConnector" } });
		expect(c.links).toEqual([]);
	});
	it("failed: same step with the installer's message", () => {
		const c = card({ facts: cli, setups: setups({ agentId: "claude-code-acp", action: "add-connector", phase: "failed", message: "Needs permission" }) });
		expect(c.row).toBe("3");
		expect(c.error).toBe("Needs permission");
		expect(c.primary?.busy).toBeFalsy();
	});
	it("checking: Connector added, disabled Checking…", () => {
		const c = card({ facts: cli, setups: setups({ agentId: "claude-code-acp", action: "add-connector", phase: "checking", awaitEpoch: 2 }) });
		expect(c.state).toBe("checking");
		expect(c.body).toEqual({ key: "firstRun.checkingSetup.addConnector", params: { agent: "Claude Code" } });
		expect(c.primary).toMatchObject({ busy: true, label: { key: "firstRun.checkingSetup.button" } });
	});
	it("unreachable: names the configured command; Open settings, Re-detect, Use another agent", () => {
		const c = card({ facts: cli, setups: setups({ agentId: "claude-code-acp", action: "add-connector", phase: "unreachable" }) });
		expect(c.state).toBe("unreachable");
		expect(c.title).toEqual({ key: "firstRun.unreachable.title", params: { agent: "Claude Code" } });
		expect(c.body).toEqual({ key: "firstRun.unreachable.addConnector", params: { command: "claude-agent-acp" }, code: ["command"] });
		expect(c.primary?.action).toEqual({ kind: "open-settings" });
		expect(linkKinds(c)).toEqual(["redetect", "use-another-agent"]);
	});
	it("an entry for the target owns the card even where this surface would show row 2", () => {
		const c = card({ facts: facts({ ready: ["kiro-cli"], cliOnly: ["claude-code-acp"] }), setups: setups({ agentId: "claude-code-acp", action: "add-connector", phase: "running" }) });
		expect(c.state).toBe("running");
	});
	it("an entry for the 3′ subject shows on a surface whose target differs", () => {
		const c = card({ facts: facts({ cliOnly: ["codex-acp"] }), setups: setups({ agentId: "codex-acp", action: "add-connector", phase: "checking", awaitEpoch: 2 }) });
		expect(c.state).toBe("checking");
		expect(c.agentId).toBe("codex-acp");
	});
	it("an entry owns the card over stale-facts Checking for agents…", () => {
		const c = card({ factsStale: true, facts: cli, setups: setups({ agentId: "claude-code-acp", action: "install", phase: "checking", awaitEpoch: 2 }) });
		expect(c.state).toBe("checking");
	});
	it("an entry doesn't resurrect a card once the tab has messages", () => {
		expect(resolveFirstRunCard(input({ messageCount: 2, setups: setups({ agentId: "claude-code-acp", action: "install", phase: "running" }) }))).toBeNull();
	});
});

describe("settlePending (T3)", () => {
	const checking: SetupEntry = { agentId: "claude-code-acp", action: "add-connector", phase: "checking", awaitEpoch: 3 };
	it("a probe started before awaitEpoch never settles", () => {
		expect(settlePending(checking, facts({ epoch: 2, ready: ["claude-code-acp"] }))).toBe("unchanged");
	});
	it("a probe at or after awaitEpoch settles ready or unreachable", () => {
		expect(settlePending(checking, facts({ epoch: 3, ready: ["claude-code-acp"] }))).toBe("ready");
		expect(settlePending(checking, facts({ epoch: 4, ready: [] }))).toBe("unreachable");
	});
	it("waits until ready has answered", () => {
		expect(settlePending(checking, facts({ epoch: 3, ready: null }))).toBe("unchanged");
		expect(settlePending(checking, null)).toBe("unchanged");
	});
	it("running, failed and unreachable entries are never settled by facts", () => {
		const f = facts({ epoch: 9, ready: ["claude-code-acp"] });
		expect(settlePending({ agentId: "claude-code-acp", action: "install", phase: "running" }, f)).toBe("unchanged");
		expect(settlePending({ agentId: "claude-code-acp", action: "install", phase: "failed", message: "x" }, f)).toBe("unchanged");
		expect(settlePending({ agentId: "claude-code-acp", action: "install", phase: "unreachable" }, f)).toBe("unchanged");
	});
});
