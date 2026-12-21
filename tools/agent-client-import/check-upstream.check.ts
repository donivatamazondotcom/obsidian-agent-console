/**
 * `npm run check:agent-client-import` — the I495 release check (release.md
 * Step 2.5). Blocking: any error fails the run and exits non-zero.
 *
 * 1. Fixture key scan: every key of every fixture in ./fixtures (files saved by
 *    a real upstream build, named for the upstream tag that wrote them) must be
 *    classified in src/services/import/agentClientShape.ts.
 * 2. Adapter run: each fixture, and probe variants of it, goes through the real
 *    import adapter; every mapped key must land where the key map says.
 * 3. Upstream cross-check: for the newest fixture's tag, upstream's settings
 *    types, preset registry and defaults are read from the `upstream` git remote
 *    (fetched into refs/agent-client-check/<tag>, never refs/tags) and checked
 *    against the key map and Agent Console's defaults.
 * 4. Latest-tag compare: the newest fixture's tag must equal the latest stable
 *    upstream tag; offline is a failure.
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { App } from "obsidian";
import { createAgentClientAdapter } from "../../src/services/import/agentClientAdapter";
import { DEFAULT_SETTINGS, type MigrateKeyFn } from "../../src/services/settings-normalizer";
import {
	extractUpstreamShape,
	fixtureTag,
	latestStableTag,
	newestFixtureTag,
	unclassifiedFixtureKeys,
	upstreamShapeErrors,
} from "./upstream-shape";
import { adapterErrors, type RunImport } from "./adapter-assertions";

const REPO = path.resolve(__dirname, "../..");
const FIXTURES = path.join(__dirname, "fixtures");
const UPSTREAM_REPO = "https://github.com/RAIT-09/obsidian-agent-client.git";

function git(args: string[]): string {
	return execFileSync("git", args, { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function tryGit(args: string[]): string | null {
	try {
		return git(args);
	} catch {
		return null;
	}
}

/** The real adapter over a fake vault: no secrets exist, the migrator writes nothing. */
const runImport: RunImport = async (raw, base) => {
	const app = {
		vault: {
			configDir: "vault-config",
			adapter: { exists: async () => true, read: async () => JSON.stringify(raw) },
		},
		secretStorage: { getSecret: () => null, setSecret: () => {}, listSecrets: () => [] },
	} as unknown as App;
	// Real migrator order (plugin.migrateLegacyApiKey), no writes.
	const migrateKey: MigrateKeyFn = (defaultId, _fallback, currentId, plain) =>
		currentId ? currentId : plain.trim() ? defaultId : "";
	const current = structuredClone(base ?? DEFAULT_SETTINGS);
	const adapter = createAgentClientAdapter({ app, migrateKey, getCurrentSettings: () => current });
	const preview = await adapter.preview();
	if (!preview) throw new Error("adapter found no importable settings");
	const slice = await adapter.apply(preview);
	return { ...current, ...slice };
};

describe("Agent Client import check (release Step 2.5)", () => {
	it("every upstream key is classified and imports as mapped", async () => {
		const errors: string[] = [];
		const report: string[] = [];
		const files = readdirSync(FIXTURES).filter((f) => f.endsWith(".json")).sort();
		for (const f of files) {
			if (!fixtureTag(f)) errors.push(`fixture \`${f}\` isn't named agent-client-<X.Y.Z>[-legacy].json`);
		}
		const newest = newestFixtureTag(files);
		if (!newest) errors.push("no fixtures found in tools/agent-client-import/fixtures");
		const legacy = files.filter((f) => f.endsWith("-legacy.json"));
		const hasPlain = (f: string) => {
			const r = JSON.parse(readFileSync(path.join(FIXTURES, f), "utf8")) as Record<string, unknown>;
			return ["claude", "codex", "gemini"].some((k) => {
				const a = r[k] as Record<string, unknown> | undefined;
				return typeof a?.apiKey === "string" && a.apiKey.trim() !== "";
			});
		};
		if (legacy.length !== 1 || !hasPlain(legacy[0])) {
			errors.push("fixtures must include exactly one agent-client-<X.Y.Z>-legacy.json saved by a pre-0.12 build with a plaintext apiKey (release contract)");
		}

		// 1 + 2: fixtures.
		for (const f of files) {
			const raw = JSON.parse(readFileSync(path.join(FIXTURES, f), "utf8")) as Record<string, unknown>;
			const keyErrors = unclassifiedFixtureKeys(raw).map((e) => `${f}: ${e}`);
			errors.push(...keyErrors);
			const adapterErrs = await adapterErrors(f, raw, runImport, DEFAULT_SETTINGS);
			errors.push(...adapterErrs);
			report.push(
				`  ${f}: ${Object.keys(raw).length} top-level keys, ${keyErrors.length} unclassified, ${adapterErrs.length} import errors`,
			);
		}

		// 3 + 4: upstream.
		let latest: string | null = null;
		let sha = "?";
		if (tryGit(["remote", "get-url", "upstream"]) === null) {
			errors.push(`no \`upstream\` git remote; add it: git remote add upstream ${UPSTREAM_REPO}`);
		} else {
			const tags = tryGit(["ls-remote", "--tags", "upstream"]);
			if (tags === null) {
				report.push("Latest upstream: unknown (offline)");
				errors.push("could not reach the `upstream` remote, so the latest-tag compare can't run");
			} else {
				latest = latestStableTag(
					tags
						.split("\n")
						.map((l) => l.split("\t")[1] ?? "")
						.filter((r) => r.startsWith("refs/tags/") && !r.endsWith("^{}"))
						.map((r) => r.slice("refs/tags/".length)),
				);
			}
			if (newest) {
				const ref = `refs/agent-client-check/${newest}`;
				tryGit(["fetch", "-q", "--no-tags", "upstream", `refs/tags/${newest}:${ref}`]);
				const commit = tryGit(["rev-parse", "--verify", "-q", `${ref}^{commit}`]);
				if (commit === null) {
					errors.push(`could not fetch upstream tag ${newest} into ${ref}`);
				} else {
					sha = commit.trim().slice(0, 8);
					const show = (p: string) => tryGit(["show", `${ref}:${p}`]) ?? "";
					const shape = extractUpstreamShape({
						pluginTs: show("src/plugin.ts"),
						agentTs: show("src/types/agent.ts"),
						presetAgentsTs: show("src/services/preset-agents.ts"),
					});
					errors.push(...upstreamShapeErrors(shape, DEFAULT_SETTINGS).map((e) => `upstream ${newest}: ${e}`));
					report.push(
						`  upstream ${newest} source: ${shape.settingsPaths.length} typed settings paths, ${shape.presets.length} presets`,
					);
				}
			}
			if (latest) report.push(`Latest upstream: ${latest}`);
			if (latest && newest && latest !== newest) {
				errors.push(
					`newest fixture is ${newest} but the latest stable upstream release is ${latest}: save a fixture from ${latest} (release.md Step 2.5 item 3, RELEASING.md § Agent Client import check)`,
				);
			}
		}

		process.stdout.write(
			[
				`Checked Agent Client ${newest ?? "?"} (${sha})`,
				`Newest fixture: Agent Client ${newest ?? "none"}`,
				...report,
				errors.length === 0 ? "✓ Agent Client import check passed" : `✗ ${errors.length} problem(s):`,
				...errors.map((e) => `  - ${e}`),
			].join("\n") + "\n",
		);
		expect(errors).toEqual([]);
	});
});
