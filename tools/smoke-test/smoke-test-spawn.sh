#!/bin/bash
# smoke-test-spawn.sh — spawn (or redeploy) a per-worktree smoke-test studio.
#
# Each git worktree under .trees/<name> can get its own isolated Obsidian
# vault, "ST-<name>", so smoke testing is no longer serialized on a single
# shared "studio" vault.
#
# A smoke studio is a COPY of the canonical screenshot fixtures vault, parked
# at tools/smoke-test/studios/ST-<name>/ (in the MAIN checkout, OUTSIDE any
# .trees/ worktree, gitignored). Its plugin build files are REAL COPIES of the
# worktree's build — never symlinks — so `git worktree remove` can never orphan
# the Obsidian registration or split the session store.
#
# TWO PHASES (Obsidian only reads its vault registry at startup, so a brand-new
# vault cannot be auto-opened into a running Obsidian — see the one-time open
# step below):
#
#   1. FRESH  (studio dir absent): build + copy fixtures + deploy build +
#             reset baseline + register in obsidian.json, then print a ONE-TIME
#             "open this folder as a vault" instruction and stop. Pure file prep
#             — no Obsidian needed yet.
#   2. REDEPLOY (studio dir present + vault open): rebuild + copy the new build
#             in + scoped FULL WINDOW reload (re-reads JS *and* CSS from disk) +
#             verify JS and CSS actually loaded. A full reload (not a JS-only
#             plugin hot-reload) is required because Obsidian does not re-read a
#             plugin's styles.css on a hot reload. The studio is reload-safe (no
#             precious sessions), so resetting its transient state is fine.
#             This is the normal iterate-after-a-fix path and is fully automatic.
#
# After the one-time open, the vault is known to Obsidian for the session (and
# persisted for future startups), so every later redeploy/reload/teardown is
# hands-off.
#
# Usage:   tools/smoke-test/smoke-test-spawn.sh <worktree-name> [--isolated] [--first-run] [--no-agents] [--cli-only=<ids>] [--no-node] [--path-missing=<id>:<0|1>,…] [--install-ok] [--slow-detect]
#   --isolated    run the studio in its own background Obsidian instance (fake
#                 HOME, own user data) driven by tools/smoke-test/st.ts, instead
#                 of a window in your Obsidian. Nothing is registered in your
#                 obsidian.json and there is no one-time open. Can't be combined
#                 with --first-run. Spec: [[Isolated smoke-test instances]].
#   --first-run   remove data.json + clear sessions/ so the plugin runs first-run
#                 onboarding (isFirstRun = loadData()==null). Flow #1 / #2 setup.
#   --no-agents   drop the vault-local .force-no-agents marker so detection is
#                 forced empty even on a machine with agents installed. Flow #2.
#                 Composable with --first-run for a genuine fresh-install/no-agent.
#   First-run card markers (design C; read by the plugin on every probe, so
#   writing or removing a file and then Re-detect also switches states):
#   --cli-only=<ids>  .force-cli-only: the listed ids (comma-separated) report
#                 ready; Claude Code and Codex have their CLI found; Node found.
#   --no-node     .force-no-node: npm not found (wins over --cli-only for Node).
#   --path-missing=<id>:<0|1>,…  .force-path-missing: each id's configured path
#                 is missing; 1 = its default command resolves (row 6a), 0 = not.
#   --install-ok  .force-install-ok: Add connector / Install succeed after 1.5 s
#                 without running npm.
#   --slow-detect .force-slow-detect: the ready probe takes 2 s (see Checking…).
#                 Flags trigger an action; a plain redeploy preserves studio state
#                 (reset a marker/first-run via teardown + fresh re-spawn).
# Teardown: tools/smoke-test/smoke-test-teardown.sh <worktree-name>
set -euo pipefail

# --- resolve the MAIN checkout (works from main checkout OR a worktree copy) -
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
GIT_COMMON="$(git -C "$SCRIPT_DIR" rev-parse --git-common-dir)"
case "$GIT_COMMON" in /*) ;; *) GIT_COMMON="$(cd "$SCRIPT_DIR" && cd "$GIT_COMMON" && pwd)";; esac
REPO_ROOT="$(dirname "$GIT_COMMON")"

WORKTREE_NAME=""
FIRST_RUN=false
NO_AGENTS=false
ISOLATED=false
CLI_ONLY=""
CLI_ONLY_SET=false
NO_NODE=false
PATH_MISSING=""
PATH_MISSING_SET=false
INSTALL_OK=false
SLOW_DETECT=false
for arg in "$@"; do
	case "$arg" in
		--first-run) FIRST_RUN=true ;;
		--no-agents) NO_AGENTS=true ;;
		--isolated) ISOLATED=true ;;
		--cli-only=*) CLI_ONLY="${arg#--cli-only=}"; CLI_ONLY_SET=true ;;
		--no-node) NO_NODE=true ;;
		--path-missing=*) PATH_MISSING="${arg#--path-missing=}"; PATH_MISSING_SET=true ;;
		--install-ok) INSTALL_OK=true ;;
		--slow-detect) SLOW_DETECT=true ;;
		--*)
			echo "unknown flag: $arg" >&2
			echo "usage: $0 <worktree-name> [--isolated] [--first-run] [--no-agents] [--cli-only=<ids>] [--no-node] [--path-missing=<id>:<0|1>,…] [--install-ok] [--slow-detect]" >&2
			exit 2
			;;
		*)
			if [ -z "$WORKTREE_NAME" ]; then
				WORKTREE_NAME="$arg"
			else
				echo "unexpected extra argument: $arg" >&2
				exit 2
			fi
			;;
	esac
done
if [ -z "$WORKTREE_NAME" ]; then
	echo "usage: $0 <worktree-name> [--isolated] [--first-run] [--no-agents] [--cli-only=<ids>] [--no-node] [--path-missing=<id>:<0|1>,…] [--install-ok] [--slow-detect]" >&2
	echo "  --isolated    run the studio in its own background Obsidian instance (st.ts)" >&2
	echo "  --first-run   remove data.json + clear sessions/ so isFirstRun triggers (Flow #1)" >&2
	echo "  --no-agents   drop the .force-no-agents marker so detection is forced empty (Flow #2)" >&2
	echo "  first-run card markers: --cli-only=<ids> --no-node --path-missing=<id>:<0|1>,… --install-ok --slow-detect" >&2
	exit 2
fi

# Validate --path-missing before any build: each entry is <id>:<0|1>.
if [ "$PATH_MISSING_SET" = true ]; then
	if [ -z "$PATH_MISSING" ]; then
		echo "✗ --path-missing expects <id>:<0|1> entries, got nothing" >&2
		exit 2
	fi
	IFS=',' read -r -a PM_ENTRIES <<< "$PATH_MISSING"
	for entry in "${PM_ENTRIES[@]}"; do
		case "$entry" in
			?*:0|?*:1) ;;
			*)
				echo "✗ --path-missing expects <id>:<0|1> entries, got: $entry" >&2
				exit 2
				;;
		esac
	done
fi

if [ "$ISOLATED" = true ] && [ "$FIRST_RUN" = true ]; then
	echo "✗ --isolated can't be combined with --first-run: first run means no data.json, so there is nowhere" >&2
	echo "  to put the agents' real HOME and PATH, and detection under the instance's fake HOME says nothing" >&2
	echo "  about a real first run. Use the non-isolated path for first-run flows." >&2
	exit 2
fi

WORKTREE_DIR="$REPO_ROOT/.trees/$WORKTREE_NAME"
VAULT_NAME="ST-$WORKTREE_NAME"
STUDIO_DIR="$REPO_ROOT/tools/smoke-test/studios/$VAULT_NAME"
PLUGIN_DIR="$STUDIO_DIR/.obsidian/plugins/agent-console"
FIXTURES="$REPO_ROOT/tools/screenshots/fixtures/studio"
INSTANCE_DIR="$REPO_ROOT/tools/smoke-test/studios/.instances/$VAULT_NAME"
# st.ts next to this script (it resolves studios from the main checkout itself);
# tsx from this checkout's node_modules, else the main checkout's.
ST_SCRIPT="$SCRIPT_DIR/st.ts"
ST_TSX="${ST_TSX:-$(cd "$SCRIPT_DIR/../.." && pwd)/node_modules/.bin/tsx}"
[ -x "$ST_TSX" ] || ST_TSX="$REPO_ROOT/node_modules/.bin/tsx"
st() { "$ST_TSX" "$ST_SCRIPT" "$@"; }

# --- helpers ---------------------------------------------------------------
# Bound every obsidian CLI call (macOS has no `timeout`); the CLI hangs on the
# GUI vault-picker when a vault name is ambiguous/unknown.
ob() { perl -e 'alarm shift; exec @ARGV' 15 obsidian "$@"; }

# The eval CLI prefixes results with "=> "; strip it plus quotes/whitespace.
vault_name_check() {
	ob vault="$VAULT_NAME" eval code='window.app.vault.getName()' 2>/dev/null \
		| sed 's/^=> *//' | tr -d '"' | tr -d '[:space:]'
}

wait_until_open() {
	local tries=0
	while [ "$tries" -lt 20 ]; do
		[ "$(vault_name_check)" = "$VAULT_NAME" ] && return 0
		sleep 1; tries=$((tries + 1))
	done
	return 1
}

deploy_build() {
	# Copy the worktree's freshly built artifacts in as REAL files. rm first so
	# we never write THROUGH a symlink back into the main checkout.
	mkdir -p "$PLUGIN_DIR"
	local f
	for f in main.js styles.css manifest.json; do
		[ -f "$WORKTREE_DIR/$f" ] || { echo "✗ build artifact missing: $WORKTREE_DIR/$f" >&2; exit 1; }
		rm -f "$PLUGIN_DIR/$f"
		cp "$WORKTREE_DIR/$f" "$PLUGIN_DIR/$f"
	done
}

# Apply the first-run flow mutations to the deployed plugin dir. Orthogonal to
# the build artifacts (deploy_build only touches main.js/styles.css/manifest):
#   --no-agents  drops the vault-local .force-no-agents marker so the plugin's
#                detection probe returns empty even on a machine WITH agents
#                installed — exercises the getting-started/install dead-end.
#   --first-run  removes data.json (+ .bak) and clears sessions/ so the plugin
#                sees loadData()==null and runs maybeFirstRunOnboarding once.
# Composable: --first-run --no-agents = a genuine fresh install with no agents.
apply_flow_mode() {
	if [ "$NO_AGENTS" = true ]; then
		touch "$PLUGIN_DIR/.force-no-agents"
		echo "  --no-agents: dropped .force-no-agents marker (detection forced empty)"
	fi
	if [ "$CLI_ONLY_SET" = true ]; then
		printf '%s\n' "${CLI_ONLY//,/ }" > "$PLUGIN_DIR/.force-cli-only"
		echo "  --cli-only: .force-cli-only (ready: ${CLI_ONLY:-none})"
	fi
	if [ "$NO_NODE" = true ]; then
		touch "$PLUGIN_DIR/.force-no-node"
		echo "  --no-node: .force-no-node (npm not found)"
	fi
	if [ "$PATH_MISSING_SET" = true ]; then
		: > "$PLUGIN_DIR/.force-path-missing"
		IFS=',' read -r -a PM_ENTRIES <<< "$PATH_MISSING"
		for entry in "${PM_ENTRIES[@]}"; do
			printf '%s %s\n' "${entry%:*}" "${entry##*:}" >> "$PLUGIN_DIR/.force-path-missing"
		done
		echo "  --path-missing: .force-path-missing ($PATH_MISSING)"
	fi
	if [ "$INSTALL_OK" = true ]; then
		touch "$PLUGIN_DIR/.force-install-ok"
		echo "  --install-ok: .force-install-ok (setup succeeds without npm)"
	fi
	if [ "$SLOW_DETECT" = true ]; then
		touch "$PLUGIN_DIR/.force-slow-detect"
		echo "  --slow-detect: .force-slow-detect (ready probe +2 s)"
	fi
	if [ "$FIRST_RUN" = true ]; then
		rm -f "$PLUGIN_DIR/data.json" "$PLUGIN_DIR/data.json.bak"
		rm -f "$PLUGIN_DIR"/sessions/*.json 2>/dev/null || true
		echo "  --first-run: removed data.json + cleared sessions/ (isFirstRun will trigger)"
	fi
}

build_worktree() {
	if [ ! -d "$WORKTREE_DIR/node_modules" ]; then
		echo "▶ installing deps in worktree (npm ci)…"
		(cd "$WORKTREE_DIR" && npm ci --prefer-offline)
	fi
	echo "▶ building plugin in worktree…"
	(cd "$WORKTREE_DIR" && npm run build >/tmp/smoke-build-"$WORKTREE_NAME".log 2>&1) \
		|| { echo "✗ build failed — see /tmp/smoke-build-$WORKTREE_NAME.log" >&2; tail -20 /tmp/smoke-build-"$WORKTREE_NAME".log >&2; exit 1; }
	echo "  build ok"
}

# Verify the OUTCOME through st (same checks as the non-isolated redeploy below):
# the vault answers, the plugin loaded, and a late plugin CSS rule is present.
verify_isolated() {
	local name plug css
	name="$(st eval "$WORKTREE_NAME" 'app.vault.getName()' 2>/dev/null | tr -d '"[:space:]')"
	plug="$(st eval "$WORKTREE_NAME" '!!app.plugins.plugins["agent-console"]' 2>/dev/null | tr -d '[:space:]')"
	css="$(st eval "$WORKTREE_NAME" '(function(){for(var i=0;i<document.styleSheets.length;i++){try{var r=document.styleSheets[i].cssRules;for(var j=0;j<r.length;j++){if((r[j].selectorText||"").indexOf("agent-client-toolbar-spacer")>=0)return "ok"}}catch(e){}}return "missing"})()' 2>/dev/null | tr -d '"[:space:]')"
	if [ "$name" = "$VAULT_NAME" ] && [ "$plug" = "true" ] && [ "$css" = "ok" ]; then
		echo "✓ $VAULT_NAME running isolated with the latest build (JS + CSS loaded)"
		echo "  drive it:   npx tsx tools/smoke-test/st.ts eval $WORKTREE_NAME '<js>'   (also: reload, restart, settings, screenshot, focus, status)"
		echo "  restart it: npx tsx tools/smoke-test/st.ts restart $WORKTREE_NAME   (never Cmd+Q: the Dock would relaunch your own Obsidian)"
		echo "  tear down:  tools/smoke-test/smoke-test-teardown.sh $WORKTREE_NAME"
	else
		echo "✗ verification failed: name='${name:-<empty>}' (want '$VAULT_NAME'), plugin-loaded='${plug:-<empty>}', css-loaded='${css:-<empty>}'" >&2
		exit 1
	fi
}

isolated_up_and_verify() {
	st up "$WORKTREE_NAME" || exit 1
	verify_isolated
}

print_open_instructions() {
	cat <<EOF

────────────────────────────────────────────────────────────────────────────
ONE-TIME STEP — open this folder as a vault in Obsidian:

  $STUDIO_DIR

  In Obsidian: vault switcher → "Open folder as vault". In the macOS folder
  chooser press Cmd+Shift+G, paste the path above, Enter, then Open.

(Obsidian only learns about a new vault at startup, so a running Obsidian can't
be told to open a brand-new vault non-interactively. This is needed once per
worktree; after it, redeploys/reloads/teardown are fully automatic.)

Then re-run:   tools/smoke-test/smoke-test-spawn.sh $WORKTREE_NAME
to deploy the latest build, or just start smoke testing.
────────────────────────────────────────────────────────────────────────────
EOF
}

# --- validate worktree -----------------------------------------------------
if [ ! -d "$WORKTREE_DIR" ]; then
	echo "✗ no worktree at $WORKTREE_DIR" >&2
	echo "  existing worktrees:" >&2
	git -C "$REPO_ROOT" worktree list >&2
	exit 1
fi
BRANCH="$(git -C "$WORKTREE_DIR" rev-parse --abbrev-ref HEAD)"
echo "▶ worktree '$WORKTREE_NAME' on branch '$BRANCH' -> vault '$VAULT_NAME'$( [ "$ISOLATED" = true ] && echo ' (isolated instance)')"

# --- mode guard, both directions --------------------------------------------
# Two Obsidian processes must never write the same data.json, workspace.json
# or sessions/. The --isolated half is st.ts's guard G (run below); this is the
# non-isolated half: refuse a studio that is, or was last, run isolated.
if [ "$ISOLATED" = false ]; then
	ISO_REASON=""
	if [ -f "$INSTANCE_DIR/state.json" ]; then
		ISO_REASON="it has isolated instance state ($INSTANCE_DIR/state.json)"
	elif ps -axww -o command= 2>/dev/null | grep -F -- "--user-data-dir=$INSTANCE_DIR/userdata" | grep -vq grep; then
		ISO_REASON="its isolated instance is running"
	elif [ -f "$PLUGIN_DIR/data.json" ] && grep -q '"AC_SMOKE_RUN"' "$PLUGIN_DIR/data.json"; then
		ISO_REASON="its data.json carries isolated-run agent env (AC_SMOKE_RUN)"
	fi
	if [ -n "$ISO_REASON" ]; then
		echo "✗ $VAULT_NAME is an isolated studio: $ISO_REASON." >&2
		echo "  Keep using:  tools/smoke-test/smoke-test-spawn.sh $WORKTREE_NAME --isolated" >&2
		echo "  or stop it and start over:  npx tsx tools/smoke-test/st.ts down $WORKTREE_NAME && tools/smoke-test/smoke-test-teardown.sh $WORKTREE_NAME" >&2
		exit 1
	fi
else
	[ -x "$ST_TSX" ] || { echo "✗ tsx not found ($ST_TSX); run npm ci" >&2; exit 1; }
	st _guard "$WORKTREE_NAME" || exit 1
fi

# --- FRESH spawn vs REDEPLOY -----------------------------------------------
if [ ! -d "$STUDIO_DIR" ]; then
	# ---------- FRESH (pure file prep; vault not open yet) ----------
	build_worktree
	echo "▶ creating fresh smoke studio from fixtures…"
	mkdir -p "$(dirname "$STUDIO_DIR")"
	rsync -a \
		--exclude '.obsidian/plugins/agent-console/main.js' \
		--exclude '.obsidian/plugins/agent-console/styles.css' \
		--exclude '.obsidian/plugins/agent-console/manifest.json' \
		--exclude '.obsidian/plugins/agent-console-profiler-probe/data.json' \
		--exclude '.DS_Store' \
		"$FIXTURES/" "$STUDIO_DIR/"
	deploy_build
	# Clean baseline: seed from the template, then strip settings keys that have
	# code defaults so a FRESH smoke vault opens with DEFAULT settings (e.g.
	# restoreTabsOnStartup -> plugin default `true`), not the template's pinned
	# values. Only agent/runtime config + first-run suppressors are kept; the
	# settings-normalizer fills code defaults for everything dropped. The shared
	# template keeps its pinned values for the screenshot fixture (setup.sh),
	# which deliberately wants restore-off for deterministic captures.
	if [ -f "$PLUGIN_DIR/data.template.json" ]; then
		cp "$PLUGIN_DIR/data.template.json" "$PLUGIN_DIR/data.json"
		SMOKE_DATA_JSON="$PLUGIN_DIR/data.json" python3 - <<'PY'
import json, os
p = os.environ["SMOKE_DATA_JSON"]
d = json.load(open(p))
# Whitelist: agent/runtime config + first-run suppressors. Everything else
# (all UI/behavior settings) is dropped so the plugin applies code defaults.
keep = {
	"claude", "codex", "gemini", "kiro", "customAgents", "nodePath",
	"migrationNoticeShown", "legacySessionsMigrated", "settingsImportOfferShown",
}
seeded = {k: v for k, v in d.items() if k in keep}
# Smoke vaults open on vertical tabs, the layout smoke tests are run in. The
# code default for a vault that already has data.json is the top bar, so set
# it here; --first-run deletes data.json and gets the new-install default.
seeded["tabDisplay"] = "vertical"
json.dump(seeded, open(p, "w"), indent=2)
PY
	fi

	apply_flow_mode

	# Seed workspace.json with an Agent Console chat leaf so tab restore works on
	# first open (Obsidian recreates leaves from workspace.json at startup;
	# without this, a fresh vault has no leaf → no restore → S1.4 fails).
	# The leaf type MUST be the plugin's registered view type, or Obsidian drops
	# the leaf at startup and creates a new one with a new id, so state seeded
	# into perLeafTabStates never restores (I216). Read VIEW_TYPE_CHAT from the
	# worktree's own source so the seed always matches the build being deployed.
	STUDIO_DIR="$STUDIO_DIR" CHAT_VIEW_TYPE_TS="$WORKTREE_DIR/src/ui/chat-view-type.ts" python3 - <<'PY'
import json, os, re, secrets, sys
studio = os.environ["STUDIO_DIR"]
src_path = os.environ["CHAT_VIEW_TYPE_TS"]
try:
    src = open(src_path).read()
except OSError as e:
    sys.exit(f"✗ cannot read view type source {src_path}: {e}")
m = re.search(r'export\s+const\s+VIEW_TYPE_CHAT\s*=\s*["\']([^"\']+)["\']', src)
if not m:
    sys.exit(f"✗ VIEW_TYPE_CHAT not found in {src_path}; refusing to seed a guessed leaf type")
view_type = m.group(1)
ws_path = os.path.join(studio, ".obsidian", "workspace.json")
leaf_id = secrets.token_hex(8)
ws = {
    "main": {
        "id": secrets.token_hex(8),
        "type": "split",
        "children": [{
            "id": secrets.token_hex(8),
            "type": "tabs",
            "children": [{
                "id": leaf_id,
                "type": "leaf",
                "state": {"type": view_type, "state": {}}
            }],
            "currentTab": 0
        }],
        "direction": "vertical"
    },
    "active": leaf_id
}
with open(ws_path, "w") as f:
    json.dump(ws, f, indent=2)
print(f"  seeded workspace.json with {view_type} leaf (id={leaf_id})")
PY

	if [ "$ISOLATED" = true ]; then
		echo "✓ smoke studio prepped: $STUDIO_DIR"
		isolated_up_and_verify
		exit 0
	fi

	# Register in obsidian.json (idempotent by path; atomic write). This makes
	# the vault selectable once Obsidian next reads the registry.
	STUDIO_DIR="$STUDIO_DIR" python3 - <<'PY'
import json, os, secrets, time, pathlib
cfg = pathlib.Path.home() / "Library/Application Support/obsidian/obsidian.json"
studio = os.environ["STUDIO_DIR"]
d = json.loads(cfg.read_text())
vaults = d.setdefault("vaults", {})
if not any(v.get("path") == studio for v in vaults.values()):
    vid = secrets.token_hex(8)  # 16 hex chars, matching Obsidian's id format
    vaults[vid] = {"path": studio, "ts": int(time.time() * 1000), "open": False}
    tmp = cfg.with_suffix(".json.tmp"); tmp.write_text(json.dumps(d)); os.replace(tmp, cfg)
    print(f"  registered vault id={vid}")
else:
    print("  vault already registered")
PY
	echo "✓ smoke studio prepped: $STUDIO_DIR"
	print_open_instructions
	exit 0
fi

# ---------- REDEPLOY, isolated (the instance owns data.json while live) ----------
if [ "$ISOLATED" = true ]; then
	echo "▶ redeploying into existing $VAULT_NAME (isolated; smoke session state preserved)…"
	build_worktree
	deploy_build
	apply_flow_mode
	if st status "$WORKTREE_NAME" 2>&1 | awk -v v="$VAULT_NAME" '$1 == v && $2 == "up" { f = 1 } END { exit !f }'; then
		# Full window reload, not a plugin hot-reload: re-reads styles.css too.
		st reload "$WORKTREE_NAME" || exit 1
		verify_isolated
	else
		isolated_up_and_verify
	fi
	exit 0
fi

# ---------- REDEPLOY (studio exists; needs the vault open) ----------
echo "▶ redeploying into existing $VAULT_NAME (smoke session state preserved)…"
if [ "$(vault_name_check)" != "$VAULT_NAME" ]; then
	# Vault is registered but not currently open. It's a KNOWN vault now, so the
	# obsidian:// URI resolves it (unlike a brand-new vault).
	echo "  vault not open — opening via obsidian:// …"
	open "obsidian://open?vault=$VAULT_NAME" 2>/dev/null || true
	if ! wait_until_open; then
		echo "✗ could not open $VAULT_NAME automatically." >&2
		print_open_instructions
		exit 1
	fi
fi
build_worktree
deploy_build
apply_flow_mode
# Reload so the studio runs the freshly deployed build. A plugin hot-reload
# (`plugin:reload`) reloads the plugin's JS but does NOT re-read its styles.css
# from disk — so a CSS change would be INVISIBLE in the smoke test (this gap
# once shipped a broken launcher layout: the bolt floated right because the
# updated spacer CSS never loaded). A full window reload re-reads everything
# from disk (manifest + main.js + styles.css). The studio is reload-safe — no
# precious ACP sessions, unlike the working vault.
ob vault="$VAULT_NAME" eval code='window.app.commands.executeCommandById("app:reload")' >/dev/null 2>&1 || true
# app:reload tears down and rebuilds the renderer (and its IPC bridge); wait for
# the window to come back before verifying.
sleep 3
if ! wait_until_open; then
	echo "✗ studio '$VAULT_NAME' did not come back after reload" >&2
	exit 1
fi

# --- verify the OUTCOME (not a proxy) --------------------------------------
# JS: the plugin object exists. CSS: a representative LATE plugin rule
# (.agent-client-toolbar-spacer, near the end of styles.css) is present in the
# loaded CSSOM — proving the stylesheet actually re-loaded AND was not
# truncated by an unclosed block (the exact failure this reload fix and the
# styles.css syntax guard both target). Update the selector if that class is
# ever renamed.
NAME="$(vault_name_check)"
PLUG="$(ob vault="$VAULT_NAME" eval code='!!window.app.plugins.plugins["agent-console"]' 2>/dev/null | sed 's/^=> *//' | tr -d '[:space:]')"
CSS="$(ob vault="$VAULT_NAME" eval code='(function(){for(var i=0;i<document.styleSheets.length;i++){try{var r=document.styleSheets[i].cssRules;for(var j=0;j<r.length;j++){if((r[j].selectorText||"").indexOf("agent-client-toolbar-spacer")>=0)return "ok"}}catch(e){}}return "missing"})()' 2>/dev/null | sed 's/^=> *//' | tr -d '"' | tr -d '[:space:]')"
if [ "$NAME" = "$VAULT_NAME" ] && [ "$PLUG" = "true" ] && [ "$CSS" = "ok" ]; then
	echo "✓ redeployed — vault '$VAULT_NAME' open, agent-console JS + CSS loaded with the latest build"
	echo "  tear down when done:  tools/smoke-test/smoke-test-teardown.sh $WORKTREE_NAME"
else
	echo "✗ verification failed: name='${NAME:-<empty>}' (want '$VAULT_NAME'), plugin-loaded='${PLUG:-<empty>}', css-loaded='${CSS:-<empty>}'" >&2
	exit 1
fi
