/**
 * Kiro CLI V3 S5: persistent permission choices return canonical consent.
 *
 * Verified live on 2.34.3-nightly.3 (2026-11-01, Q2): with no
 * `_meta.kiro.consent` in the reply, "Always allow" already persists for the
 * current chat and the exact resource — the server defaults scope to
 * "session". The guide (§5, §9) still asks a Kiro-aware client to return the
 * consent explicitly for persistent options, so the plugin sends exactly the
 * server's default: scope "session", the request's resource, its workspace
 * root. One-time options send nothing. Requests without consent context (V2)
 * are answered exactly as before.
 *
 * Spec: [[Kiro CLI V3 Support]] § S5.
 */
import { describe, expect, it, vi } from "vitest";
import * as acp from "@agentclientprotocol/sdk";

import { PermissionManager } from "../permission-handler";
import { kiroConsentForChoice, kiroScopeOffer, clientShellType } from "../kiro-v3";
import type { PermissionScopeChoice } from "../../types/chat";
import { AcpHandler } from "../acp-handler";
import { registerClientHandlers } from "../acp-client";
import type { TerminalManager } from "../terminal-handler";
import type { Logger } from "../../utils/logger";
import type { SessionUpdate } from "../../types/session";

const OPTIONS: acp.PermissionOption[] = [
	{ optionId: "accept", name: "Allow", kind: "allow_once" },
	{ optionId: "always-accept", name: "Always allow", kind: "allow_always" },
	{ optionId: "reject", name: "Deny", kind: "reject_once" },
	{ optionId: "always-reject", name: "Always deny", kind: "reject_always" },
];

const V3_CONSENT = {
	capability: "shell",
	resource: "npm run test",
	triggeringResource: "npm run test",
	workspaceRoot: "/vault",
	askType: "implicit",
};

function v3Request(consent: Record<string, unknown> = V3_CONSENT): acp.RequestPermissionRequest {
	return {
		sessionId: "s1",
		toolCall: { toolCallId: "call-1", title: "npm run test", status: "pending" },
		options: OPTIONS,
		_meta: { kiro: { consent } },
	} as acp.RequestPermissionRequest;
}

function v2Request(): acp.RequestPermissionRequest {
	return {
		sessionId: "s1",
		toolCall: { toolCallId: "call-1", title: "npm run test", status: "pending" },
		options: OPTIONS,
		_meta: { trustOptions: [{ id: "t", label: "Trust" }] },
	} as unknown as acp.RequestPermissionRequest;
}

function makeManager(autoAllow = false) {
	const updates: SessionUpdate[] = [];
	const manager = new PermissionManager({ onSessionUpdate: (u) => updates.push(u) }, () => autoAllow);
	return { manager, updates };
}

/** Ask, then answer with `optionId` through the same path the UI uses. */
async function answer(
	request: acp.RequestPermissionRequest,
	optionId: string,
	choice?: PermissionScopeChoice,
): Promise<acp.RequestPermissionResponse> {
	const { manager, updates } = makeManager();
	const pending = manager.request(request);
	const shown = updates.find((u) => u.type === "tool_call") as Extract<SessionUpdate, { type: "tool_call" }>;
	manager.respond(shown.permissionRequest!.requestId, optionId, choice);
	return pending;
}

const VAULT_EXACT: PermissionScopeChoice = { scope: "workspace", match: "exact" };

// Without a scope choice (e.g. the keyboard path), the reply is the server's
// own default: this chat, this exact resource.
describe("V3: persistent choices return canonical consent", () => {
	it("Always allow → selected option + session-scoped consent for the request's resource", async () => {
		await expect(answer(v3Request(), "always-accept")).resolves.toEqual({
			outcome: { outcome: "selected", optionId: "always-accept" },
			_meta: { kiro: { consent: { scope: "session", resource: "npm run test", workspaceRoot: "/vault" } } },
		});
	});

	it("Always deny gets the same consent shape", async () => {
		const res = await answer(v3Request(), "always-reject");
		expect(res.outcome).toEqual({ outcome: "selected", optionId: "always-reject" });
		expect(res._meta).toEqual({
			kiro: { consent: { scope: "session", resource: "npm run test", workspaceRoot: "/vault" } },
		});
	});

	it("uses the triggering resource when it differs from the gated one (as the server does)", async () => {
		const res = await answer(
			v3Request({ ...V3_CONSENT, resource: "npm", triggeringResource: "npm run lint" }),
			"always-accept",
		);
		expect(res._meta).toEqual({
			kiro: { consent: { scope: "session", resource: "npm run lint", workspaceRoot: "/vault" } },
		});
	});

	it.each(["accept", "reject"])("a one-time choice (%s) sends no consent", async (optionId) => {
		const res = await answer(v3Request(), optionId);
		expect(res).toEqual({ outcome: { outcome: "selected", optionId } });
	});

	it("sends no consent when the server says the choice can't be persisted", async () => {
		const res = await answer(v3Request({ ...V3_CONSENT, persistableConsent: false }), "always-accept");
		expect(res).toEqual({ outcome: { outcome: "selected", optionId: "always-accept" } });
	});

	it("omits workspaceRoot when the server sent none", async () => {
		const { workspaceRoot: _omit, ...noRoot } = V3_CONSENT;
		const res = await answer(v3Request(noRoot), "always-accept");
		expect(res._meta).toEqual({ kiro: { consent: { scope: "session", resource: "npm run test" } } });
	});

	// I547: file tools outside the vault carry no workspace root, so the UI
	// answers on the first click with no scope choice; the reply still pins
	// this chat and the exact path.
	it("omits workspaceRoot for a file read when the server sent none", async () => {
		const res = await answer(
			v3Request({ capability: "fs_read", resource: "/private/tmp/x", askType: "implicit" }),
			"always-accept",
		);
		expect(res._meta).toEqual({ kiro: { consent: { scope: "session", resource: "/private/tmp/x" } } });
	});
});

describe("V2 and auto-allow are unchanged", () => {
	it("V2: a request without consent context gets no _meta", async () => {
		await expect(answer(v2Request(), "always-accept")).resolves.toEqual({
			outcome: { outcome: "selected", optionId: "always-accept" },
		});
	});

	it("auto-allow answers the one-time allow with no consent, even on V3", async () => {
		const { manager } = makeManager(true);
		await expect(manager.request(v3Request())).resolves.toEqual({
			outcome: { outcome: "selected", optionId: "accept" },
		});
	});
});

// S5 option (a), 2026-11-01: the user picks how long a persistent choice
// lasts (this vault by default, or this chat) and, for shell commands, the
// exact command or Kiro's own suggested pattern (e.g. "npm run *").
describe("V3: the user's scope choice shapes the consent", () => {
	it("this vault + exact command → workspace scope, exact resource", async () => {
		const res = await answer(v3Request(), "always-accept", VAULT_EXACT);
		expect(res._meta).toEqual({
			kiro: { consent: { scope: "workspace", resource: "npm run test", workspaceRoot: "/vault" } },
		});
	});

	it("this vault + pattern → workspace scope, the pattern", async () => {
		const res = await answer(v3Request(), "always-accept", { scope: "workspace", match: "pattern" });
		expect(res._meta).toEqual({
			kiro: { consent: { scope: "workspace", resource: "npm run *", workspaceRoot: "/vault" } },
		});
	});

	it("this chat only + pattern → session scope, the pattern", async () => {
		const res = await answer(v3Request(), "always-reject", { scope: "session", match: "pattern" });
		expect(res._meta).toEqual({
			kiro: { consent: { scope: "session", resource: "npm run *", workspaceRoot: "/vault" } },
		});
	});

	it("falls back to this chat when the server sent no workspace root", async () => {
		const { workspaceRoot: _omit, ...noRoot } = V3_CONSENT;
		const res = await answer(v3Request(noRoot), "always-accept", VAULT_EXACT);
		expect(res._meta).toEqual({ kiro: { consent: { scope: "session", resource: "npm run test" } } });
	});

	it("a scope choice on a one-time option still sends nothing", async () => {
		const res = await answer(v3Request(), "accept", VAULT_EXACT);
		expect(res).toEqual({ outcome: { outcome: "selected", optionId: "accept" } });
	});
});

describe("the UI is told which scope choices to offer", () => {
	it("V3 shell: persistent options offer the vault and Kiro's pattern; one-time options offer nothing", () => {
		const { manager, updates } = makeManager();
		void manager.request(v3Request());
		const shown = updates.find((u) => u.type === "tool_call") as Extract<SessionUpdate, { type: "tool_call" }>;
		const offers = Object.fromEntries(shown.permissionRequest!.options.map((o) => [o.optionId, o.scopeOffer]));
		const offer = { workspace: true, resource: "npm run test", pattern: "npm run *" };
		expect(offers).toEqual({ accept: undefined, "always-accept": offer, reject: undefined, "always-reject": offer });
	});

	it("V2: no option offers a scope choice", () => {
		const { manager, updates } = makeManager();
		void manager.request(v2Request());
		const shown = updates.find((u) => u.type === "tool_call") as Extract<SessionUpdate, { type: "tool_call" }>;
		expect(shown.permissionRequest!.options.every((o) => o.scopeOffer === undefined)).toBe(true);
	});
});

describe("kiroScopeOffer", () => {
	const meta = (c: Record<string, unknown>) => ({ kiro: { consent: { ...V3_CONSENT, ...c } } });
	it("no pattern for a single-word command, a wildcard, an env assignment, or sudo/env/doas", () => {
		for (const resource of ["ls", "*", "FOO=1 npm test", "sudo rm x", "env X=1 a", "doas x y"]) {
			expect(kiroScopeOffer("allow_always", meta({ resource, triggeringResource: resource }))?.pattern).toBeUndefined();
		}
	});
	it("no pattern for non-shell capabilities", () => {
		expect(kiroScopeOffer("allow_always", meta({ capability: "fs_write", resource: "/vault/a.md", triggeringResource: undefined }))).toEqual({
			workspace: true,
			resource: "/vault/a.md",
		});
	});
	it("no vault scope without a workspace root", () => {
		expect(kiroScopeOffer("allow_always", meta({ workspaceRoot: undefined }))?.workspace).toBe(false);
	});
	// I547: an offer with no workspace choice and no pattern would open a
	// scope step with nothing to choose, so there is no offer at all.
	it("nothing without a workspace root for a non-shell tool", () => {
		for (const capability of ["fs_read", "fs_write", "fs_list"]) {
			expect(
				kiroScopeOffer("allow_always", meta({ capability, resource: "/private/tmp/x", triggeringResource: undefined, workspaceRoot: undefined })),
			).toBeUndefined();
			expect(
				kiroScopeOffer("reject_always", meta({ capability, resource: "/private/tmp/x", triggeringResource: undefined, workspaceRoot: undefined })),
			).toBeUndefined();
		}
	});
	it("nothing without a workspace root for a shell command with no pattern", () => {
		for (const resource of ["ls", "FOO=1 npm test"]) {
			expect(kiroScopeOffer("allow_always", meta({ resource, triggeringResource: resource, workspaceRoot: undefined }))).toBeUndefined();
		}
	});
	it("still an offer for a shell command with a pattern, or any request with a workspace root", () => {
		expect(kiroScopeOffer("allow_always", meta({ workspaceRoot: undefined }))).toEqual({
			workspace: false,
			resource: "npm run test",
			pattern: "npm run *",
		});
		expect(kiroScopeOffer("allow_always", meta({ resource: "ls", triggeringResource: "ls" }))).toEqual({
			workspace: true,
			resource: "ls",
		});
		expect(kiroScopeOffer("allow_always", meta({ capability: "fs_read", resource: "/vault/a.md", triggeringResource: undefined }))).toEqual({
			workspace: true,
			resource: "/vault/a.md",
		});
	});
	it("nothing for one-time kinds, non-persistable consent, or V2", () => {
		expect(kiroScopeOffer("allow_once", meta({}))).toBeUndefined();
		expect(kiroScopeOffer("allow_always", meta({ persistableConsent: false }))).toBeUndefined();
		expect(kiroScopeOffer("allow_always", { trustOptions: [] })).toBeUndefined();
	});
});

// I544 P2: a pattern rule must never approve a command that runs another
// command, a loop or a group. Probe (kiro-cli 3.14.1-nightly.12, 12/28):
// Kiro checks every segment of a compound or loop on its own, so `for *` or
// `cd *` never covers the commands after them; the keyword list is kept anyway.
describe("kiroShellPattern (I544 P2)", () => {
	const shell = (resource: string) =>
		kiroScopeOffer("allow_always", {
			kiro: { consent: { ...V3_CONSENT, resource, triggeringResource: resource } },
		})?.pattern;

	it("offers no pattern for assignments, loops, $-words and command runners", () => {
		for (const resource of [
			`ST="npx tsx tools/smoke-test/st.ts"`,
			`f=$(find . -name 'x' | head -1)`,
			`f=$(find . -name 'x'`,
			`bash -c 'x'`,
			`xargs rm`,
			`/usr/bin/env python3 x`,
			`js=$(sed -e s/a/b/ x)`,
			`for f in a; do touch /tmp/zz-$f; done`,
			`$ST screenshot x`,
		]) {
			expect(shell(resource), resource).toBeUndefined();
		}
	});

	it("offers no pattern for other runners, keywords, groups and odd first words", () => {
		for (const resource of [
			"while true; do x; done",
			"if [ -f a ]; then b; fi",
			"{ a; b; }",
			"( cd x && y )",
			"python3 script.py",
			"npx tsx a.ts",
			"/bin/zsh -c x",
			"find . -name x",
			"timeout 5 x",
			"./run.sh a",
			"-x y",
			`"quoted cmd" a`,
		]) {
			expect(shell(resource), resource).toBeUndefined();
		}
	});

	it("still offers the program's pattern for an ordinary command", () => {
		expect(shell("cd /tmp")).toBe("cd *");
		expect(shell("echo hi")).toBe("echo *");
		expect(shell("a\\ b c")).toBe("a\\ b *");
	});

	// Delta 12/28: `npm *` allowed `npm exec …` (probe), and two-word rules
	// cover only their subcommand, so tools with subcommands get two words
	// from an allowlist.
	it("offers a two-word pattern for allowlisted npm, pnpm, yarn and git subcommands", () => {
		expect(shell("npm run test")).toBe("npm run *");
		expect(shell("npm test")).toBe("npm test *");
		expect(shell("pnpm run build")).toBe("pnpm run *");
		expect(shell("yarn why left-pad")).toBe("yarn why *");
		expect(shell("GIT status x")).toBe("GIT status *");
		expect(shell("git status -b")).toBe("git status *");
		expect(shell("/usr/bin/git ls-files x")).toBe("/usr/bin/git ls-files *");
	});

	it("offers no pattern for subcommands that fetch or run code, write, or aren't listed", () => {
		for (const resource of [
			"npm", "npm exec x", "npm x y", "npm explore p -- y", "pnpm dlx y", "yarn dlx y",
			"npm init y", "yarn create y", "npm install x", "pnpm add x", "yarn add x", "npm ci",
			"npm audit fix", "git", "git branch -D x", "git diff --output=f", "git log -1",
			"git show HEAD", "git range-diff --output=f a b", "git -c a=b fetch", "git myalias x",
			"git rebase --exec y", "npm --prefix x run t", "npm $X y", "git 'status' x",
			"yarn run tsx x", "yarn run-script x", "n\\pm exec x", "ba\\sh -c x", "NPM exec x",
			"BASH -c x", "npm.cmd exec x", "git.exe branch -D x",
			"cmd /c x", "powershell -Command x", "pwsh -c x", "wsl rm x", "python3.12 -c x",
			"node20 -e x", "pipx run x", "uvx x",
		]) {
			expect(shell(resource), resource).toBeUndefined();
		}
	});

	it("never throws on a first word that names an Object.prototype key", () => {
		for (const resource of ["constructor x", "__proto__ x", "toString x"]) {
			expect(() => shell(resource), resource).not.toThrow();
			expect(shell(resource), resource).toBe(`${resource.split(" ")[0]} *`);
		}
	});

	it("offers no pattern for first words that open a group or redirect", () => {
		for (const resource of ["(cd x && y)", "{a; b; }", "!x y", ">f echo x", "<in sort x"]) {
			expect(shell(resource), resource).toBeUndefined();
		}
	});

	it("keeps no pattern after a leading assignment until Kiro confirms rule matching (K20)", () => {
		expect(shell("TZ=X date -r 1")).toBeUndefined();
		expect(shell("FOO=1 npm test")).toBeUndefined();
	});

	it("never throws on an unclosed quote or substitution", () => {
		for (const resource of [`a 'b`, `a "b`, "a $(b", "a `b"]) {
			expect(() => shell(resource)).not.toThrow();
		}
	});
});

describe("kiroConsentForChoice", () => {
	it("is undefined without consent context or for a non-persistent kind", () => {
		expect(kiroConsentForChoice("allow_always", undefined)).toBeUndefined();
		expect(kiroConsentForChoice("allow_once", { kiro: { consent: V3_CONSENT } })).toBeUndefined();
	});
	it("ignores malformed consent context instead of guessing", () => {
		expect(kiroConsentForChoice("allow_always", { kiro: { consent: { resource: 7 } } })).toBeUndefined();
		expect(kiroConsentForChoice("allow_always", { kiro: { consent: "x" } })).toBeUndefined();
	});
	it("logs nothing", () => {
		const spy = vi.spyOn(console, "log");
		kiroConsentForChoice("allow_always", { kiro: { consent: V3_CONSENT } });
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});
});

// Found in the S5 smoke (2026-11-01): with `terminal: true`, Kiro asks the
// client which shell its terminals use (`_kiro/terminal/shell_type`, read in
// the 2.34.3-nightly.3 bundle). Unanswered, the shell is "unknown", Kiro
// can't verify a saved rule would match, and it offers only Allow / Deny.
describe("V3: Kiro learns which shell Agent Console's terminals use", () => {
	it("clientShellType names the shell the terminal handler spawns", () => {
		expect(clientShellType({ platform: "darwin", loginShell: "/bin/zsh", wslMode: false })).toBe("zsh");
		expect(clientShellType({ platform: "linux", loginShell: "/usr/bin/bash", wslMode: false })).toBe("bash");
		expect(clientShellType({ platform: "win32", loginShell: "", wslMode: true })).toBe("wsl");
		expect(clientShellType({ platform: "win32", loginShell: "", wslMode: false })).toBe("cmd");
	});

	it("answers _kiro/terminal/shell_type over the real handler wiring", async () => {
		const logger = { log() {}, warn() {}, error() {}, debug() {}, info() {} } as unknown as Logger;
		const handler = new AcpHandler(
			new PermissionManager({ onSessionUpdate: () => {} }, () => false),
			{} as TerminalManager,
			() => "/vault",
			() => "s1",
			logger,
			() => "zsh",
		);
		let agentSide: acp.AgentContext | undefined;
		const agentApp = acp.agent().onConnect((c) => {
			agentSide = c.client;
		});
		registerClientHandlers(acp.client({ name: "agent-console" }), handler).connect(agentApp);
		await vi.waitFor(() => expect(agentSide).toBeDefined());
		await expect(agentSide!.request("_kiro/terminal/shell_type", { sessionId: "s1" })).resolves.toEqual({
			shellType: "zsh",
		});
	});
});

