# Releasing Agent Console

The release pipeline is automated via [`.github/workflows/release.yaml`](./.github/workflows/release.yaml). Pushing a version tag triggers the build, attests provenance, and creates a draft GitHub Release with `main.js`, `manifest.json`, and `styles.css` attached. The maintainer reviews the draft, adds release notes, and publishes it.

## Recipe

```bash
# 1. On main, up to date
git checkout main
git pull --ff-only

# 1b. Perf gate (Gate B-v1, BLOCKING since 2026-07-31): fails on any regression
#     >15% vs the committed baseline (threshold calibrated at ~2x the measured
#     same-machine noise). If a regression is an intended tradeoff, ratchet with
#     `npm run gate -- --update` and commit the baseline. Only meaningful on the
#     machine that seeded the baseline (the maintainer's).
npm run gate

# 1c. Screenshot gate (blocking): the `preversion` hook runs
#     `docs:screenshots:check:strict`, which FAILS the bump if any manifest
#     entry is still flagged `pending` (a shipped feature whose docs
#     screenshot hasn't been captured). Capture it (drop `pending` + commit
#     the image) or remove the entry to clear the gate. Run it early to see
#     what's outstanding:
npm run docs:screenshots:check:strict

# 1d. Runtime profile (Gate B-phase2, NON-BLOCKING): record a runtime-perf
#     history point for over-time regression tracking. Needs the fixtures
#     `studio` vault open in Obsidian (attaches over dev:cdp; refuses any
#     vault but studio / ST-*). Build first: studio loads the main
#     checkout's main.js. Appends a median-of-5 point to
#     tools/profile/profile-history.jsonl and prints the trend; it NEVER
#     blocks the release. An incomplete run records nothing (exit 1) — see
#     tools/profile/README.md. Commit the point now: step 2's `npm version`
#     refuses a modified tracked file. Skip if the studio isn't open.
npm run build
npm run profile:record
npm run profile:trend
git add tools/profile/profile-history.jsonl
git commit -m "chore: runtime-profile history point"

# 2. Bump version. Auto-updates manifest.json + package.json + versions.json
#    via version-bump.mjs. Use: patch | minor | major
#    (preversion runs the screenshot gate above — the bump aborts if pending.)
npm version patch -m "chore: release v%s"

# 3. Push commit + tag together
git push --follow-tags origin main

# 4. CI builds and creates a draft release with the 3 assets
#    Watch: https://github.com/donivatamazondotcom/obsidian-agent-console/actions

# 5. Once CI completes, edit notes and publish the draft
gh release view v<x.y.z> --web
#    Add release notes (template below), click Publish release
```

BRAT users auto-pick up the new version within ~24h, or via "Check for updates".

## Agent Client import check

Agent Console imports settings from Agent Client (upstream `RAIT-09/obsidian-agent-client`), which changes how it saves settings between releases. Agent Client 0.12 moved built-in agents to `presetAgents`, and the import missed it because every test fixture used the old shape. `npm run check:agent-client-import` is the release gate for this (release Step 2.5 in the maintainer's release flow):

```bash
npm run check:agent-client-import
```

It exits non-zero on any problem and prints, for example:

```
Checked Agent Client 0.13.3 (6ba77734)
Newest fixture: Agent Client 0.13.3
  agent-client-0.13.3.json: 25 top-level keys, 0 unclassified, 0 import errors
  upstream 0.13.3 source: 47 typed settings paths, 11 presets
Latest upstream: 0.13.3
✓ Agent Client import check passed
```

**Release contract.** The fixtures in `tools/agent-client-import/fixtures/` are `data.json` files saved by a real upstream Agent Client build, each named for the upstream tag that wrote it (`agent-client-<X.Y.Z>.json`), plus one pre-0.12 file with plaintext keys, `agent-client-0.10.6-legacy.json`. Every top-level, nested, per-preset and per-custom-agent key in a fixture must be listed in `src/services/import/agentClientShape.ts` as mapped, ignored (deliberately skipped or no Agent Console counterpart, with the reason) or legacy. Any other key fails. The newest fixture's tag must equal the latest stable upstream tag. Hand-written variants for unit tests are built inside the tests, never stored in `fixtures/`.

What it checks:

1. **Fixture key scan.** Every key of every fixture is classified.
2. **Adapter run.** Each fixture goes through the real import adapter. Every mapped key must land where the key map says. Each mapped key is also probed with values that differ from Agent Console's defaults, so a key the adapter never reads fails even when the save left it at a default.
3. **Upstream source.** For the newest fixture's tag, the check fetches the tag from the `upstream` remote into `refs/agent-client-check/<tag>` (never `refs/tags`, where the fork's own tags live) and reads `src/plugin.ts`, `src/types/agent.ts` and `src/services/preset-agents.ts` there. It fails on a typed key or preset the key map doesn't list, on a mapped key that moved, when upstream's defaults for an imported agent differ from Agent Console's (the "left at defaults" rule depends on them matching), and when upstream's default agent is no longer its first preset.
4. **Latest release.** It compares the newest fixture with the latest stable upstream tag (`git ls-remote --tags upstream`). Offline, it prints `Latest upstream: unknown (offline)` and fails.

It needs the `upstream` remote: `git remote add upstream https://github.com/RAIT-09/obsidian-agent-client.git`.

**When it fails:**

- *Unclassified key:* decide what Agent Console does with it. Map it (add it to `MAPPED_PATHS` with its target and probes, and make the adapter carry it) or list it in `IGNORED_PATHS` / `IGNORED_PRESETS` with the reason. Add a unit test for a mapped key.
- *Upstream defaults differ:* align Agent Console's `DEFAULT_SETTINGS` for that agent, or change how the import decides an agent was "left at defaults".
- *Newest fixture is older than the latest upstream release:* save a fixture from the new release. Build upstream at the tag, install the build as the `agent-client` plugin in a scratch isolated studio whose `agent-client/data.json` was deleted first, set dummy values only by editing its in-memory settings and calling its own `saveSettings()` (key references as plain id strings, so no secret is created; the repo is public), then copy its `data.json` to `fixtures/agent-client-<tag>.json`. The maintainer's release flow (Step 2.5 item 3) has the exact commands.

`chatViewLocation` is not imported (upstream's options have no Agent Console counterpart). The release studio's Fresh import check of it holds because Agent Console keeps its own value (`right` in the studio). The release studio's **Keys, plaintext** and **Legacy-shape file** scenarios use `agent-client-0.10.6-legacy.json`.

## Versioning

Semver, fork-independent of upstream:

- **Patch** (1.0.x): bug fixes only, no new features, no breaking changes
- **Minor** (1.x.0): new features, backward compatible
- **Major** (x.0.0): breaking changes (rare; e.g., default folder names changing, plugin id changing)

Bump `minAppVersion` in `manifest.json` only when adopting a newer Obsidian API. `version-bump.mjs` keeps `versions.json` in sync automatically.

## Release notes template

Use this in the GitHub Release notes when publishing the draft:

```markdown
## What's new

- **<feature>** – <one-sentence value statement>

## Bug fixes

- Fixed <issue>: <one-line description> (#<PR number>)

## Contributors

Thanks to @<contributor> for <contribution>.

## Install

Via [BRAT](https://github.com/TfTHacker/obsidian42-brat): `donivatamazondotcom/obsidian-agent-console`
```

## Hotfix

For urgent fixes (broken release, security):

1. Branch from `main`: `git checkout -b fix/<short-name>`
2. Apply fix, commit, push, optionally PR for CI verification
3. Merge to `main`
4. Run the standard release recipe above with `npm version patch`

## Recovery: workflow didn't run

If the CI release workflow doesn't fire on a tag push:

1. Check Actions are enabled: https://github.com/donivatamazondotcom/obsidian-agent-console/settings/actions
2. Manually trigger via the Actions tab → Release workflow → Run workflow on `main`, OR
3. Manual fallback:
   ```bash
   npm run build
   gh release create v<x.y.z> main.js manifest.json styles.css \
     --title "v<x.y.z>" --draft
   ```
   (Then edit notes and publish in the web UI.)
