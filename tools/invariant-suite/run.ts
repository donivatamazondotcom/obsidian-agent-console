/**
 * In-Obsidian invariant suite runner.
 *
 * Usage:
 *   npx tsx tools/invariant-suite/run.ts --vault ST-<worktree>
 *   npx tsx tools/invariant-suite/run.ts --vault studio --only INV-2,INV-4
 *
 * Probes a RUNNING Obsidian instance over the obsidian CLI's CDP surface
 * (same substrate as tools/screenshots). An isolated ST studio
 * (smoke-test-spawn.sh --isolated) is out of the CLI's reach, so the runner
 * detects it and drives it over st.ts's CDP connection instead (I425). Asserts standing invariants that
 * jsdom unit tests cannot reach: real workspace focus, keymap scope stack,
 * persisted plugin data on disk.
 *
 * SAFETY: some probes mutate disposable UI state (e.g. INV-1 opens a new
 * chat tab). The runner therefore refuses to target anything but a smoke
 * vault (studio / ST-*) unless --allow-vault is passed explicitly. Never
 * point it at a working vault — see the agent-console skill rules.
 *
 * Exit code: 0 when no invariant fails (todo/skip do not fail the run),
 * 1 on any failure, 2 on harness-level errors.
 *
 * Spec: vault note "Verification Overhaul" (Pillar 3).
 */
import { log, logError } from "../lib/cli-log";
import { Cdp, type CdpTransport } from "../screenshots/lib/cdp";
import { StError, isolatedStudioKind, openIsolatedTransport, type StudioKind } from "../smoke-test/st";
import {
	ensureChatViewOpen,
	invariants,
	type InvariantResult,
} from "./lib/invariants";

export interface CliArgs {
	vault: string | null;
	only: string[] | null;
	allowVault: boolean;
}

export function parseArgs(argv: string[]): CliArgs {
	const args: CliArgs = { vault: null, only: null, allowVault: false };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--vault") args.vault = argv[++i] ?? null;
		else if (a === "--only")
			args.only = (argv[++i] ??"").split(",").map((s) => s.trim()).filter(Boolean);
		else if (a === "--allow-vault") args.allowVault = true;
	}
	return args;
}

/**
 * Only disposable smoke vaults are allowed by default. INV-1 creates a
 * tab; a working vault holds live agent sessions we must never disturb.
 */
export function isAllowedVault(vault: string | null, allowOverride: boolean): boolean {
	if (allowOverride) return vault !== null;
	if (!vault) return false;
	return vault === "studio" || vault.startsWith("ST-");
}

export function formatReport(results: InvariantResult[]): string {
	const icon: Record<string, string> = {
		pass: "✓",
		fail: "✗",
		skip: "•",
		todo: "…",
	};
	const lines = results.map(
		(r) =>
			`  ${icon[r.status]} ${r.id} ${r.status.toUpperCase().padEnd(4)} ${r.name} — ${r.detail} [guards: ${r.guards}]`,
	);
	const fails = results.filter((r) => r.status === "fail").length;
	const passes = results.filter((r) => r.status === "pass").length;
	const todos = results.filter((r) => r.status === "todo").length;
	const skips = results.filter((r) => r.status === "skip").length;
	lines.push("");
	lines.push(
		`  ${passes} pass, ${fails} fail, ${skips} skip, ${todos} todo (of ${results.length})`,
	);
	return lines.join("\n");
}

/** st's worktree-name rule (st.ts parseArgs). */
const validWt = (wt: string): boolean => /^[A-Za-z0-9._-]+$/.test(wt) && wt !== "." && wt !== "..";

/** Which driver reaches `vault`, or why none can. Pure. */
export function pickDriver(vault: string, k: StudioKind): "cli" | "isolated" | { error: string } {
	if (!vault.startsWith("ST-")) return "cli";
	const wt = vault.slice(3);
	switch (k.kind) {
		case "state":
			return "isolated";
		case "registered":
			return "cli";
		case "none":
			return {
				error: `no smoke studio ${vault} under tools/smoke-test/studios; spawn it: tools/smoke-test/smoke-test-spawn.sh ${wt} [--isolated]. If ${vault} is still listed in Obsidian, run tools/smoke-test/smoke-test-teardown.sh --prune`,
			};
		case "isolated-down":
			return k.signal === "marker"
				? { error: `${vault} is an isolated studio with no instance state; run: npx tsx tools/smoke-test/st.ts up ${wt} (it starts the instance or adopts a running one)` }
				: {
						error: `${vault} has no isolated instance state and isn't in your Obsidian vault list. If it runs isolated: npx tsx tools/smoke-test/st.ts up ${wt} (it starts the instance or adopts a running one). Otherwise re-run tools/smoke-test/smoke-test-spawn.sh ${wt}.`,
					};
	}
}

export interface Target {
	cdp: Cdp;
	label: string;
	close(): void;
}

export interface TargetDeps {
	kind: (wt: string) => StudioKind;
	openIsolatedTransport: (wt: string) => Promise<{ transport: CdpTransport; port: number; close(): void }>;
}

/** Build the Cdp for `vault`: over st's connection for an up isolated studio, else the CLI (bounded at 15 s per call). */
export async function resolveTarget(vault: string, deps: TargetDeps): Promise<Target | { error: string }> {
	let driver: ReturnType<typeof pickDriver> = "cli";
	if (vault.startsWith("ST-")) {
		const wt = vault.slice(3);
		if (!validWt(wt)) return { error: `bad worktree name in --vault ${vault}` };
		driver = pickDriver(vault, deps.kind(wt));
	}
	if (typeof driver === "object") return driver;
	if (driver === "isolated") {
		const wt = vault.slice(3);
		const isSt = (e: unknown): boolean => e instanceof StError;
		try {
			const t = await deps.openIsolatedTransport(wt);
			return { cdp: new Cdp({ vault, transport: t.transport }), label: `isolated instance, port ${t.port}`, close: () => t.close() };
		} catch (e) {
			if (isSt(e)) return { error: (e as Error).message };
			throw e;
		}
	}
	return { cdp: new Cdp({ vault, commandTimeoutMs: 15_000 }), label: "obsidian CLI", close: () => {} };
}

/** The vault-name round trip. Returns an error message, or null when the target is the vault we asked for. */
export async function preflightName(cdp: Pick<Cdp, "evaluate">, vault: string, viaCli: boolean): Promise<string | null> {
	let name: string;
	try {
		name = await cdp.evaluate<string>("window.app.vault.getName()");
	} catch (err) {
		const suffix = viaCli && vault.startsWith("ST-") ? ` If ${vault} is an isolated studio, run: npx tsx tools/smoke-test/st.ts up ${vault.slice(3)}` : "";
		const ask = viaCli ? "is it open in Obsidian?" : "did the isolated instance reload or quit?";
		return `Cannot reach vault "${vault}" over CDP — ${ask} (${err instanceof Error ? err.message : String(err)})${suffix}`;
	}
	if (name !== vault) return `Vault mismatch: asked for "${vault}" but CDP resolved "${name}". Aborting — the vault= scope did not land.`;
	return null;
}

async function main(): Promise<number> {
	const args = parseArgs(process.argv.slice(2));
	if (!args.vault) {
		logError(
			"Usage: npx tsx tools/invariant-suite/run.ts --vault <studio|ST-name> [--only INV-1,INV-2] [--allow-vault]",
		);
		return 2;
	}
	if (!isAllowedVault(args.vault, args.allowVault)) {
		logError(
			`Refusing to run against vault "${args.vault}" — invariant probes mutate disposable UI state and must only target smoke vaults (studio / ST-*). Pass --allow-vault to override if you are certain.`,
		);
		return 2;
	}

	const target = await resolveTarget(args.vault, { kind: (wt) => isolatedStudioKind(wt), openIsolatedTransport });
	if ("error" in target) {
		logError(target.error);
		return 2;
	}
	try {
		return await runOn(target, { ...args, vault: args.vault });
	} finally {
		target.close();
	}
}

async function runOn(target: Target, args: CliArgs & { vault: string }): Promise<number> {
	const { cdp } = target;
	// Preflight: the target vault must be open and be the vault we think it is.
	const problem = await preflightName(cdp, args.vault, !cdp.isolated);
	if (problem) {
		logError(problem);
		return 2;
	}

	await ensureChatViewOpen(cdp);

	const selected = args.only
		? invariants.filter((inv) => args.only?.includes(inv.id))
		: invariants;
	if (selected.length === 0) {
		logError(`--only matched no invariants (have: ${invariants.map((i) => i.id).join(", ")})`);
		return 2;
	}

	const results: InvariantResult[] = [];
	for (const inv of selected) {
		try {
			const { status, detail } = await inv.run(cdp);
			results.push({ id: inv.id, name: inv.name, guards: inv.guards, status, detail });
		} catch (err) {
			results.push({
				id: inv.id,
				name: inv.name,
				guards: inv.guards,
				status: "fail",
				detail: `probe threw: ${err instanceof Error ? err.message : String(err)}`,
			});
		}
	}

	log(`\nInvariant suite — vault "${args.vault}" (${target.label})\n`);
	log(formatReport(results));
	log("");
	return results.some((r) => r.status === "fail") ? 1 : 0;
}

// Only execute when run directly (not when imported by tests).
if (process.argv[1] && /run\.(ts|js)$/.test(process.argv[1])) {
	main().then(
		(code) => process.exit(code),
		(err) => {
			logError(err);
			process.exit(2);
		},
	);
}
