# Invariant suite

Automated assertions against a **running Obsidian** for the standing behaviors that keep regressing at the platform boundary — the layer jsdom unit tests structurally cannot reach (real workspace focus, keymap scope stack, persisted plugin data on disk, startup ordering).

Runs over the obsidian CLI's CDP surface (`dev:cdp`), reusing the screenshot pipeline's `Cdp` wrapper. No plugin reload, no app restart — probes attach to the live instance.

## Usage

```bash
# Against a per-worktree smoke studio (the default smoke target)
npx tsx tools/invariant-suite/run.ts --vault ST-<worktree>

# Against the shared fixtures studio
npx tsx tools/invariant-suite/run.ts --vault studio

# Subset
npx tsx tools/invariant-suite/run.ts --vault studio --only INV-2,INV-4
```

Or via npm: `npm run invariants -- --vault ST-<worktree>`.

The target vault must already be open in Obsidian. The runner verifies the `vault=` scope actually landed (name round-trip) before probing.

**Isolated studios** (`smoke-test-spawn.sh <worktree> --isolated`) work with the same command. Your `obsidian` CLI can't reach their background instance, so the runner detects one and drives it over `st`'s CDP connection; the report header says which driver ran (`isolated instance, port N` or `obsidian CLI`). The instance must be up (`npx tsx tools/smoke-test/st.ts up <worktree>`). When `ST-<worktree>` can't be reached, the runner exits 2 with the fix for that case (`st up`, or the spawn command when the studio doesn't exist) and never opens Obsidian's vault picker; CLI calls are bounded at 15 s.

Don't run `st reload`/`restart` or a redeploy while the suite runs. A reload mid-run can show as skips with exit 0, and a restart as probe failures (tracked in I426).

## Safety

Some probes mutate disposable UI state (INV-1 opens a new chat tab). The runner **refuses any vault that is not `studio` or `ST-*`**. `--allow-vault` overrides — never use it against a working vault; live agent sessions must not be disturbed.

## Invariants

| Id | Asserts | Guards (regression class) |
|----|---------|---------------------------|
| INV-1 | Composer textarea holds focus after the new-chat command | focus-return class |
| INV-2 | Keymap scope returns to root scope on blur (no lingering chat-UI scopes) | scope-leak class |
| INV-3 | Saved-session index ⇔ disk artifacts ⇔ per-leaf tab slices all resolve. A helper record no tab ever saved (`helperOf`, no `helperSynced`, no `lastTurnAt`) has no transcript file by design and is counted, not flagged (I428). Assumes no save is in flight | restore / session-store-split class |
| INV-4 | `getAvailableAgents()` is non-empty, unique, includes enabled custom agents and the default agent | picker/dropdown wiring class |
| INV-5 | Notification click reveal path: `revealOwningLeaf` wiring exists and reactivates the chat leaf from a background state (cross-window OS race stays human via SF-6) | notification class |
| INV-6 | Quick-prompt chips all carry non-empty labels | cold-start label race |
| INV-7 | A2UI surface button labels stay inside the button box (no horizontal overflow, no growth past the surface card) — measured on an off-screen replica against the live stylesheet | label-overflow class |
| INV-10 | Vertical tab rail keys and the key list carry no `aria-label` or `title` (an Obsidian tooltip would double the flyout or cover the rail), every key is named via `aria-labelledby`, and inactive keys aren't painted with Obsidian's button fill; skips when Tab display is Horizontal | rail tooltip / theme-mismatch class |
| INV-11 | A scrolled-up chat keeps its reading position through a pane drag, growth above the view, and a reply streaming in above the trailing elements (no follow-the-stream anchor) — off-screen replicas against the live stylesheet, with drifting controls | scroll-anchoring class |
| INV-12 | Nothing in the chat view's `.view-content` computes to `-webkit-app-region: no-drag` or `drag` (out-of-flow replica of every Obsidian no-drag target, plus a live scan with a planted self-test), and every `no-drag` rule in Obsidian's `app.css` is covered by the I51 rule or on an exact-string allowlist; theme and plugin rules are listed as warnings | title-bar drag dead above the chat leaf (I51) |

Statuses: `pass` / `fail` / `skip` (precondition absent in this vault) / `todo` (probe not implemented). Only `fail` sets a non-zero exit code.

## When to run

Before each PR's human smoke test (after deploying the build to the smoke vault): the suite clears the mechanical invariants so the human pass spends its budget on UX judgment and the flow catalog (`Smoke Flows` SF-1…SF-9), not on re-verifying old mechanics.

## Adding an invariant

1. Add a probe to `lib/invariants.ts` implementing the `Invariant` interface. Keep it safe for disposable vaults; prefer read-only.
2. Map it to the regression class it guards (`guards` field) — an invariant without a shipped-regression rationale is probably a unit test in disguise.
3. Register it in the `invariants` array and this README's table.
