/**
 * Screenshot orchestrator (layer 3).
 *
 * Iterates manifest entries, drives UI state via Cdp, captures
 * screenshots, crops/encodes via sharp, and writes .webp output.
 * All external deps are injected for testability.
 *
 * Spec: [[Agent Console Screenshot Automation]] § Phase D.
 * Test contract: tools/screenshots/lib/__tests__/orchestrator.test.ts.
 */
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { isSettingsPathEntry, type ManifestEntry, type AnimationAction } from "./manifest";
import type { SettingsWindowOptions } from "./cdp";
import { settingsContentBoxesExpression } from "./settings-crop";
import type {
	AnimationFrameInput,
	EncodeGifOptions,
	EncodeGifResult,
} from "./encode-gif";
import {
	scaleRectByDevicePixelRatio,
	unionRects,
	computeCropRect,
	computeCenterExtend,
	rectIntersects,
	type Rect,
} from "./crop";
import { deriveOutputPath } from "./output";
import {
	countDistinctColors,
	DEFAULT_MIN_DISTINCT_COLORS,
} from "./content-guard";
import { checkLegibility } from "./legibility";
import {
	resolveCleanlinessConfig,
	buildCleanlinessProbeExpression,
	evaluateCleanliness,
	type CleanlinessProbeResult,
} from "./cleanliness";
import {
	resolveFrameConfig,
	type FrameOptions,
	type ChromeFrameOptions,
} from "./frame";
import { nativeSelectReplicaExpression } from "./native-select-replica";
import { VIEW_TYPE_CHAT } from "../../../src/ui/chat-view-type";
import { HIGHLIGHTS } from "../../../src/whats-new/highlights";
import * as semver from "semver";

/** I205: JSON-quoted current chat view type for the in-page expressions. */
const VIEW_JSON = JSON.stringify(VIEW_TYPE_CHAT);
/** The plugin's raw first-run probes, which forceGettingStarted stubs. */
const DETECTION_PROBES_JSON = JSON.stringify([
	"probeInstalledAgents",
	"probeCliOnly",
	"probeNode",
	"probePathMissing",
]);

/** Subset of Cdp used by the orchestrator (for DI). */
export interface CdpLike {
	evaluate<T = unknown>(
		expression: string,
		opts?: { awaitPromise?: boolean },
	): Promise<T>;
	executeCommand(commandId: string): Promise<void>;
	clickElement(selector: string): Promise<void>;
	waitForElement(selector: string, timeoutMs?: number): Promise<void>;
	getElementBounds(
		selector: string,
		last?: boolean,
	): Promise<{ x: number; y: number; width: number; height: number }>;
	hoverElement(selector: string): Promise<void>;
	clickWithCoords(selector: string): Promise<void>;
	contextMenuWithCoords(selector: string): Promise<void>;
	focusWindow(): Promise<void>;
	openNativeSelect(selector: string): Promise<void>;
	getWindowBounds(): Promise<{
		x: number;
		y: number;
		width: number;
		height: number;
		scaleFactor: number;
	}>;
	setWindowBounds(bounds: {
		x: number;
		y: number;
		width: number;
		height: number;
	}): Promise<void>;
	setWindowAlwaysOnTop(enabled: boolean): Promise<void>;
	getWorkArea(): Promise<{
		x: number;
		y: number;
		width: number;
		height: number;
		scaleFactor: number;
	}>;
	screenCaptureRegion(
		outputPath: string,
		region: { x: number; y: number; width: number; height: number },
	): Promise<void>;
	captureSettingsWindow(outputPath: string): Promise<void>;
	openSettingsHidden(tabId: string, opts: SettingsWindowOptions): Promise<void>;
	/** Run a DOM expression where the settings window's document lives (see Cdp.evaluateInSettings). */
	evaluateInSettings<T = unknown>(
		expression: string,
		opts?: { awaitPromise?: boolean },
	): Promise<T>;
	/** Move the settings page's pointer off every element (see Cdp.settingsPointerAway). */
	settingsPointerAway?(): Promise<void>;
	/** True for the isolated driver, which routes every openSettings entry to the settings path. */
	readonly isolated?: boolean;
	screenshot(outputPath: string): Promise<void>;
	setMobileEmulation(enabled: boolean): Promise<void>;
	clearViewport(): Promise<void>;
	/** Render the page at this size and device pixel ratio (Emulation.setDeviceMetricsOverride). */
	setViewport(width: number, height: number, deviceScaleFactor?: number): Promise<void>;
}

/** sharp factory — matches `import sharp from "sharp"`. Accepts a file path or an in-memory buffer (the group-crop does a second pass over the extracted content buffer). */
export type SharpFactory = (input: string | Buffer) => SharpPipeline;

interface SharpPipeline {
	extract(region: {
		left: number;
		top: number;
		width: number;
		height: number;
	}): SharpPipeline;
	resize(width: number, height?: number): SharpPipeline;
	extend(opts: {
		top: number;
		bottom: number;
		left: number;
		right: number;
		background: { r: number; g: number; b: number; alpha: number };
	}): SharpPipeline;
	raw(): SharpPipeline;
	png(): SharpPipeline;
	metadata(): Promise<{ width?: number; height?: number }>;
	webp(opts?: { quality?: number }): SharpPipeline;
	toFile(path: string): Promise<unknown>;
	toBuffer(opts?: { resolveWithObject?: boolean }): Promise<
		| Buffer
		| {
				data: Buffer;
				info: { width: number; height: number; channels: number };
		  }
	>;
}

export interface OrchestratorDeps {
	cdp: CdpLike;
	/**
	 * The fixtures template's agent `command`/`env` (and `customAgents`).
	 * When set, settings shots show these instead of the seeded run's
	 * absolute paths and run marker (isolated runs only).
	 */
	agentTemplate?: Record<string, unknown>;
	/**
	 * The seeded run's own values (resolved agent commands, HOME, PATH, run
	 * id, run folder). Settings shots fail if any shows in the crop.
	 */
	seededText?: readonly string[];
	/** What's-new registry for `whatsNew: "latest"`; the shipped one by default. */
	whatsNewHighlights?: readonly { version: string }[];
	sharp: SharpFactory;
	repoRoot: string;
	fixtureRoot: string;
	tmpDir: string;
	readFile: (path: string, encoding: string) => string;
	devicePixelRatio: number;
	/** Optional post-processor run on each written output file (e.g. drop shadow). */
	postProcess?: (outputPath: string) => Promise<void>;
	/**
	 * Decode a written image file to raw pixels for the content guard. Injected
	 * (rather than reusing `sharp` directly) so the guard's final-file read is
	 * mockable independently of the crop/bg-sampling sharp pipeline. Returns the
	 * raw pixel buffer and its channel count (stride). Read AFTER postProcess so
	 * it measures the exact committed artifact (post-shadow webp), which is what
	 * the I11 distinct-color calibration was measured against.
	 */
	loadRaw: (path: string) => Promise<{ data: Buffer; channels: number }>;
	/** Remove a file — used to unlink a degraded capture that fails the content guard. */
	unlink: (path: string) => void;
	/**
	 * Encode an ordered set of cropped PNG frames into a looping GIF (v2
	 * animation path). Injected so the orchestrator stays free of ffmpeg/fs
	 * spawning; run.ts binds the real `encodeGif` with its exec/fs deps.
	 */
	encodeGif: (opts: EncodeGifOptions) => Promise<EncodeGifResult>;
	/**
	 * Apply presentation framing (Decision 11) to a written output file,
	 * overwriting it in place. Called INSTEAD of `postProcess` for entries that
	 * opt into `frame` (the frame brings its own shadow). Injected so the
	 * orchestrator stays free of direct sharp framing; run.ts binds the real
	 * `frameImage`.
	 */
	frameImage?: (outputPath: string, opts: FrameOptions) => Promise<void>;
	/**
	 * Apply the animation-GIF chrome frame to a single cropped frame buffer
	 * (buffer in → buffer out). Injected so the orchestrator stays free of
	 * direct sharp framing; run.ts binds the real `chromeOnlyFrame`. Called per
	 * animation frame when the entry opts into `frame` with chrome "macos".
	 */
	chromeFrame?: (input: Buffer, opts: ChromeFrameOptions) => Promise<Buffer>;
	/** Report a problem that doesn't fail the entry. */
	warn?: (message: string) => void;
}

export interface CaptureResult {
	name: string;
	success: boolean;
	error?: string;
	/** Set when the entry was skipped on purpose (not a failure). */
	skipped?: string;
}

export interface CaptureAllOptions {
	/** An entry name, or a comma-separated list of names. */
	filter?: string;
	/** Returns a reason to skip an entry, or undefined to capture it. */
	skip?: (entry: ManifestEntry) => string | undefined;
	/** Called before each entry is captured (1-based index over captured entries). */
	onEntry?: (entry: ManifestEntry, index: number, total: number) => void;
}

/**
 * Why the legacy driver skips an entry, or undefined if it captures it. PR 2c
 * re-authored the menus, the heroes and the native-select shot for the
 * isolated driver (no screen-pixel crops, new target sizes), so the legacy
 * screen path can't capture them any more. The legacy path goes in the
 * release after ([[Agent Console Isolated Screenshot Capture]] § Legacy path).
 */
export function legacySkipReason(entry: ManifestEntry): string | undefined {
	if (entry.captureMode === "screen" || entry.captureMode === "screen-window") {
		return `captureMode "${entry.captureMode}" is captured on the isolated driver only`;
	}
	if (entry.initialState?.openNativeSelect) return "the native <select> shot is captured on the isolated driver only";
	return undefined;
}

/** Page size and DPR every capture renders at, unless its branch sets its own (run.ts applies it). */
export const CAPTURE_VIEWPORT = { width: 1400, height: 760 };

/**
 * Marker in the expression that reads every tab's state for forceTabStates,
 * so tests can answer that read. The read is a comment plus an object of
 * tabId → state.
 */
export const FORCED_TAB_STATES_READ = "/* forced-tab-states */";

/** How often the forced tab states are read back while they settle. */
const FORCED_TAB_STATE_POLL_MS = 500;
/** Reads in a row that must all match before the states count as settled. */
const FORCED_TAB_STATE_STABLE_READS = 4;
/** Longest the harness re-forces states before failing the entry. */
const FORCED_TAB_STATE_TIMEOUT_MS = 30_000;

type ForcedTabSpec = { label: string; state: string };

/**
 * Which seeded tabs don't show their declared state. `states` is the
 * tabId → state object the read returns, or null when it couldn't be read.
 */
export function forcedTabStateMismatches(
	specs: ForcedTabSpec[],
	ids: string[],
	states: Record<string, string> | null,
): { index: number; message: string }[] {
	const out: { index: number; message: string }[] = [];
	for (let i = 0; i < specs.length && i < ids.length; i++) {
		const actual = states?.[ids[i]];
		if (actual !== specs[i].state) {
			out.push({
				index: i,
				message: `"${specs[i].label}" shows ${actual ?? "no state"}, not ${specs[i].state}`,
			});
		}
	}
	return out;
}

async function readForcedTabStates(
	deps: OrchestratorDeps,
	view: string,
): Promise<Record<string, string> | null> {
	const raw = await deps.cdp
		.evaluate<string>(
			`${FORCED_TAB_STATES_READ} JSON.stringify(Object.fromEntries(${view}.tabManagerRef.tabs.map((t) => [t.tabId, t.state])))`,
		)
		.catch(() => null);
	if (typeof raw !== "string") return null;
	try {
		const parsed = JSON.parse(raw) as unknown;
		return parsed && typeof parsed === "object"
			? (parsed as Record<string, string>)
			: null;
	} catch {
		return null;
	}
}

const SETTLE_MS = 500;
/** Max wait for Obsidian's native tooltip (.tooltip) to render after a hover. */
const HOVER_TOOLTIP_TIMEOUT_MS = 3000;
/** Max wait for a live agent response to finish streaming before capture. */
const RESPONSE_TIMEOUT_MS = 120_000;
/** Scopes selectors to the visible tab panel (inactive panels are display:none). */
const ACTIVE_PANEL = '.agent-client-tab-panel:not([style*="none"])';
/** In-renderer expression resolving the active agent-console chat view. */
const CHAT_VIEW =
	`app.workspace.getLeavesOfType(${VIEW_JSON})[0]?.view`;

/** How long restoreSessions waits for a session's row to render in the history modal. */
const HISTORY_ROW_TIMEOUT_MS = 5000;

/**
 * Max full restore attempts for a guarded restoreSessions entry
 * (requireActiveHeaderIncludes/requireActiveSelector). The restore/reset
 * sequence can race and leave the wrong tab active; we verify the outcome
 * and retry a bounded number of times before failing.
 */
const RESTORE_MAX_ATTEMPTS = 3;
/**
 * Fixed window bounds (global logical points) used for captureMode "screen".
 * Pinned before driving the UI so the screencapture region and the static crop
 * are reproducible. Width matches the renderer viewport emulation (1400) so the
 * real-window layout agrees with what dev:screenshot-based shots see; height is
 * generous to fit header chrome + transcript + composer + an upward-opening
 * menu. Position is offset from the screen edge so the window isn't clipped.
 */
const SCREEN_CAPTURE_WINDOW = { width: 1400, height: 820 };

/**
 * Reproducible window bounds for captureMode "screen-window" (the framed
 * full-window hero). Pinned before driving the UI so the composition and the
 * captured pixel size are stable across runs. Clamped to the work area at
 * capture time; enlarge for more resolution (reflows the rule-of-thirds
 * composition, so re-verify the shot after changing it).
 */
const SCREEN_WINDOW_HERO = { width: 1600, height: 1000 };

/**
 * Restore saved sessions into tabs, building a multi-session tab bar. Shared
 * by the still hero (captureEntry) and the animated hero (captureAnimationEntry)
 * so both build the SAME tab bar. No-op when the entry has no restoreSessions.
 * See InitialState.restoreSessions for the guard/retry contract.
 */
async function restoreSessionsIntoTabs(
	entry: ManifestEntry,
	deps: OrchestratorDeps,
): Promise<void> {
	if (entry.initialState?.restoreSessions?.titles?.length) {
		const rs = entry.initialState.restoreSessions;
		const titles = rs.titles;
		const activeIndex = rs.activeIndex ?? titles.length - 1;
		const VIEW =
			`app.workspace.getLeavesOfType(${VIEW_JSON})[0]?.view`;
		const reqHeader = rs.requireActiveHeaderIncludes;
		const reqSelector = rs.requireActiveSelector;
		const guarded = Boolean(reqHeader || reqSelector);
		// Bounded retry only when a guard is configured; otherwise a single
		// pass (unchanged legacy behavior).
		const maxAttempts = guarded ? RESTORE_MAX_ATTEMPTS : 1;

		// One full restore pass: history-restore each title, drop the initial
		// auto tab, activate the chosen index, honor awaitSelector.
		const performRestore = async (): Promise<void> => {
			await deps.cdp
				.waitForElement(
					`${ACTIVE_PANEL} .agent-client-tab`,
					HOVER_TOOLTIP_TIMEOUT_MS,
				)
				.catch(() => {});
			const initialTabId = await deps.cdp
				.evaluate<string>(`${VIEW}.tabManagerRef.tabs[0]?.tabId`)
				.catch(() => null);
			for (const title of titles) {
				await deps.cdp.executeCommand(
					"agent-console:open-session-history",
				);
				await deps.cdp.waitForElement(
					".modal",
					HOVER_TOOLTIP_TIMEOUT_MS,
				);
				// The modal mounts before its rows render, so look for the row
				// until it shows up. The page returns true once clicked, else
				// the rows it shows, so a failure says what was there instead.
				const clickRow = `(() => { const items = Array.from(document.querySelectorAll("[class*=session-history-item],[class*=session-history-row]")); const row = items.find((r) => (r.textContent || "").includes(${JSON.stringify(
					title,
				)})); const b = row && row.querySelector("[class*=restore]"); if (!b) return items.slice(0, 8).map((r) => (r.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 40)); b.click(); return true; })()`;
				let clicked: unknown;
				for (const until = Date.now() + HISTORY_ROW_TIMEOUT_MS; ; ) {
					clicked = await deps.cdp.evaluate<unknown>(clickRow);
					if (clicked === true || Date.now() >= until) break;
					await sleep(ANIM_CONTENT_POLL_MS);
				}
				if (clicked !== true) {
					const rows = Array.isArray(clicked) ? (clicked as string[]) : [];
					throw new Error(
						`restoreSessions: no session-history row matching "${title}" (the history shows ${rows.length ? rows.map((r) => JSON.stringify(r)).join(", ") : "no rows"})`,
					);
				}
				await deps.cdp.waitForElement(
					`${ACTIVE_PANEL} .agent-client-message-assistant`,
					RESPONSE_TIMEOUT_MS,
				);
				await sleep(SETTLE_MS);
			}
			// Drop the initial auto-labeled (empty) tab so only the restored
			// sessions remain in the bar.
			if (initialTabId) {
				await deps.cdp.evaluate(
					`(() => { const tm = ${VIEW}.tabManagerRef; if (tm.tabs.length > 1) tm.removeTab(${JSON.stringify(
						initialTabId,
					)}); return true; })()`,
				);
				await sleep(SETTLE_MS);
			}
			// Activate the chosen restored tab so its transcript is the visible panel.
			const ids = JSON.parse(
				(await deps.cdp.evaluate<string>(
					`JSON.stringify(${VIEW}.tabManagerRef.tabs.map((t) => t.tabId))`,
				)) ?? "[]",
			) as string[];
			const idx = Math.max(0, Math.min(activeIndex, ids.length - 1));
			if (ids[idx]) {
				await deps.cdp.evaluate(
					`${VIEW}.tabManagerRef.setActiveTab(${JSON.stringify(ids[idx])})`,
				);
				await sleep(SETTLE_MS);
			}
			// Honor awaitSelector on the restore path (e.g. wait for the Mermaid
			// SVG to render on the active transcript before capture — N1).
			if (entry.awaitSelector) {
				await deps.cdp.waitForElement(
					`${ACTIVE_PANEL} ${entry.awaitSelector}`,
					RESPONSE_TIMEOUT_MS,
				);
			}
		};

		// Assert the OUTCOME — the intended session is the visible panel — not
		// merely that the sequence ran without error. Probe the active panel's
		// chat-view header text and a required selector. This guards the
		// restore/reset race that can leave the empty Claude Code auto tab
		// active, which would capture an empty transcript (the note's flake).
		const verifyActivePanel = async (): Promise<{
			ok: boolean;
			header: string;
			sel: number;
		}> => {
			const selCount = reqSelector
				? `ap.querySelectorAll(${JSON.stringify(reqSelector)}).length`
				: "1";
			const raw = await deps.cdp.evaluate<string>(
				`(() => { const ap = document.querySelector('.agent-client-tab-panel:not([style*="none"])'); if (!ap) return JSON.stringify({ header: "", sel: 0 }); const h = ap.querySelector(".agent-client-chat-view-header"); const header = h ? (h.textContent || "").trim() : ""; return JSON.stringify({ header, sel: ${selCount} }); })()`,
			);
			let header = "";
			let sel = 0;
			try {
				const parsed = JSON.parse(raw ?? "{}") as {
					header?: string;
					sel?: number;
				};
				header = parsed.header ?? "";
				sel = parsed.sel ?? 0;
			} catch {
				/* unparseable probe → treat as a failed check */
			}
			const headerOk = !reqHeader || header.includes(reqHeader);
			const selOk = !reqSelector || sel > 0;
			return { ok: headerOk && selOk, header, sel };
		};

		let lastProbe: {
			ok: boolean;
			header: string;
			sel: number;
		} | null = null;
		for (let attempt = 1; attempt <= maxAttempts; attempt++) {
			if (attempt > 1) {
				// Reset to a clean single-tab panel before retrying, so restore
				// appends onto a fresh bar (not the failed attempt's tabs).
				await deps.cdp.evaluate(
					`app.workspace.detachLeavesOfType(${VIEW_JSON})`,
				);
				await deps.cdp.executeCommand("agent-console:open-chat-view");
				await sleep(SETTLE_MS);
			}
			await performRestore();
			if (!guarded) break;
			lastProbe = await verifyActivePanel();
			if (lastProbe.ok) break;
			if (attempt >= maxAttempts) {
				throw new Error(
					`restoreSessions verification failed after ${maxAttempts} attempts: ` +
						`active header="${lastProbe.header}" (want ~="${
							reqHeader ?? "(any)"
						}"), selector "${
							reqSelector ?? "(none)"
						}" count=${lastProbe.sel}`,
				);
			}
		}

		// reconnectActive: a restored session is disconnected (no capability
		// handshake → no model/mode toolbar renders). Click Reload on the
		// verified active tab to resume the session (keeps the transcript) so
		// the model dropdown renders under the composer, then wait for it. The
		// header shows no connection state, so nothing needs hiding
		// ([[Session Title in the Chat Header]] Decision 6).
		if (rs.reconnectActive) {
			await deps.cdp.evaluate(
				`(() => { const ap = document.querySelector('.agent-client-tab-panel:not([style*="none"])'); const b = ap && ap.querySelector('[aria-label^="Reload"]'); if (b) b.click(); return Boolean(b); })()`,
			);
			await deps.cdp.waitForElement(
				`${ACTIVE_PANEL} .agent-client-toolbar-dropdown-label`,
				RESPONSE_TIMEOUT_MS,
			);
			await sleep(SETTLE_MS);
		}
	}
}

/**
 * Capture a single manifest entry: drive UI state → screenshot → crop → write.
 */
/**
 * Tab display every capture assumes unless its entry sets `tabDisplay`. The
 * fixtures vault defaults to vertical tabs for smoke testing, while most
 * committed shots show the top tab bar, so each capture pins this for the
 * duration of the entry and then puts the vault's own value back.
 */
export const CAPTURE_BASELINE_TAB_DISPLAY = "horizontal";

/** The settings patch a capture applies: the baseline under the entry's own. */
export function capturePluginSettings(
	entry: ManifestEntry,
): Record<string, string | number | boolean> {
	return {
		tabDisplay: CAPTURE_BASELINE_TAB_DISPLAY,
		...(entry.initialState?.pluginSettings ?? {}),
	};
}

/**
 * Versions for a `whatsNew: "latest"` capture: the newest release in the
 * registry, and the release before it as `lastSeen` (the next-newest registry
 * release, else the previous patch, minor or major), so the card shows exactly
 * the newest release's highlights.
 */
export function whatsNewCaptureVersions(highlights: readonly { version: string }[]): { current: string; lastSeen: string } {
	const vs = [...new Set(highlights.map((h) => semver.valid(h.version)).filter((v): v is string => v !== null))].sort(semver.rcompare);
	const current = vs[0];
	if (current === undefined) throw new Error("whatsNew: the highlights registry has no release versions");
	if (vs[1] !== undefined) return { current, lastSeen: vs[1] };
	const { major, minor, patch } = semver.parse(current) as semver.SemVer;
	const lastSeen = patch > 0 ? `${major}.${minor}.${patch - 1}` : minor > 0 ? `${major}.${minor - 1}.0` : `${major - 1}.0.0`;
	return { current, lastSeen };
}

/** Settings keys holding agent selection and launch config, restored after every entry. */
export const AGENT_STATE_KEYS = ["defaultAgentId", "claude", "codex", "gemini", "kiro", "opencode", "antigravity", "customAgents", "lastUsedModes"] as const;

/**
 * An entry couldn't put the agent settings back. captureAll stops there:
 * later entries would launch agents with this entry's command or env.
 */
/**
 * Reads the agent settings an entry can change, as JSON: the agent keys plus
 * every agent the settings-shot template swaps, so the restore covers exactly
 * what the swap can change. `readBack` marks the post-restore comparison read.
 */
function agentStateExpression(deps: OrchestratorDeps, readBack = false): string {
	const keys = JSON.stringify([...new Set([...AGENT_STATE_KEYS, ...Object.keys(deps.agentTemplate ?? {})])]);
	return `(() => { ${readBack ? "/*__acReadBack*/ " : ""}const s = app.plugins.plugins["agent-console"].settings; return JSON.stringify(${keys}.reduce((o, k) => { o[k] = s[k]; return o; }, {})); })()`;
}

export class AgentRestoreError extends Error {
	/** The error the restore itself threw. */
	readonly restoreCause: unknown;
	constructor(message: string, readonly entryName: string, options?: { cause?: unknown }) {
		super(message);
		this.restoreCause = options?.cause;
	}
}

export async function captureEntry(
	entry: ManifestEntry,
	deps: OrchestratorDeps,
): Promise<void> {
	// Clear a tooltip a prior hover shot left behind (attach-button, export).
	// Obsidian's `.tooltip` lives in document.body, so it survives the setup.sh
	// plugin reload and sat over the next composer shots. Runs before every
	// capture path; a shot that wants a tooltip makes its own via hoverSelector.
	await deps.cdp
		.evaluate(
			`(() => { const ts = document.querySelectorAll(".tooltip"); ts.forEach((t) => t.remove()); return ts.length; })()`,
		)
		.catch(() => 0);
	// Per-entry plugin settings through the settings single writer, so React
	// subscribers (useSyncExternalStore) re-render – direct mutation of
	// plugin.settings wouldn't notify them. Applied around every capture path
	// (still, animation, settings window) and restored in the finally, so a
	// failed capture can't leave the fixtures vault changed for later entries.
	const patch = capturePluginSettings(entry);
	const prior = await deps.cdp
		.evaluate<Record<string, unknown>>(
			// Return the prior values even when the disk write fails: the
			// settings writer commits in memory before it flushes.
			`(async () => { const p = app.plugins.plugins["agent-console"]; const patch = ${JSON.stringify(patch)}; const prior = {}; for (const k of Object.keys(patch)) prior[k] = p.settings[k]; try { await p.settingsService.updateSettings(patch); } catch (e) {} return prior; })()`,
			{ awaitPromise: true },
		)
		.catch(() => null);
	// Everything below is snapshotted inside the try, so a failing setup step
	// still runs every restore for what was applied before it.
	let agentSnapshot: string | undefined;
	let whatsNewArmed = false;
	const stubsDetection = Boolean(entry.initialState?.forceGettingStarted);
	let layoutPrior: { width: string | null; leftCollapsed: boolean } | undefined;
	let captureError: unknown;
	let agentRestoreError: unknown;
	try {
		// Entries that set `agentId`, `forceConnectingHold` or `agentOverride`
		// mutate agent configs directly; snapshot them and put them back
		// through the settings writer so the change can't leak into later
		// entries in the same run.
		// No .catch: inside the try, a failed snapshot stops the entry before
		// it changes anything it couldn't put back.
		agentSnapshot = await deps.cdp.evaluate<string>(agentStateExpression(deps));
		// sessionMode: the saved mode pick for the entry's agent, so the
		// session opened below starts in that mode through the plugin's own
		// restore path. lastUsedModes is in the agent snapshot.
		const mode = entry.initialState?.sessionMode;
		if (mode) {
			await deps.cdp.evaluate(
				`(async () => { const p = app.plugins.plugins["agent-console"]; const id = ${JSON.stringify(entry.agentId ?? null)} ?? p.settings.defaultAgentId; await p.settingsService.updateSettings({ lastUsedModes: { ...(p.settings.lastUsedModes || {}), [id]: ${JSON.stringify(mode)} } }); return id; })()`,
				{ awaitPromise: true },
			);
		}
		// whatsNew: "latest": run as the newest highlighted release, one release
		// past lastSeen, so the card shows on any repo version. The prior values
		// are stashed on the page before anything changes.
		if (entry.initialState?.whatsNew === "latest") {
			const v = whatsNewCaptureVersions(deps.whatsNewHighlights ?? HIGHLIGHTS);
			whatsNewArmed = true;
			await deps.cdp.evaluate(
				`(async () => { const p = app.plugins.plugins["agent-console"]; p.__acCaptureWhatsNewPrior = { version: p.manifest.version, lastSeen: p.settings.lastSeenVersion ?? null }; p.manifest.version = ${JSON.stringify(v.current)}; await p.settingsService.updateSettings({ lastSeenVersion: ${JSON.stringify(v.lastSeen)} }); return true; })()`,
				{ awaitPromise: true },
			);
		}
		// forceGettingStarted stubs the plugin's raw detection probes (the
		// first-run facts store calls them at probe time); a later entry would
		// see "no agents" (zero-tab-landing showed the first-run card). The
		// prior methods are functions, so they stay on the page.
		if (stubsDetection) {
			await deps.cdp.evaluate(
				`(() => { const p = app.plugins.plugins["agent-console"]; const prior = {}; for (const m of ${DETECTION_PROBES_JSON}) prior[m] = { own: Object.prototype.hasOwnProperty.call(p, m), fn: p[m] }; p.__acCaptureDetectPrior = prior; return true; })()`,
			);
		}
		// collapseLeftSidebar / rightSplitWidth change workspace layout, which
		// outlives the entry.
		if (entry.collapseLeftSidebar || entry.rightSplitWidth) {
			layoutPrior = await deps.cdp.evaluate<{ width: string | null; leftCollapsed: boolean }>(
				`(() => { const rs = document.querySelector(".workspace-split.mod-right-split"); return { width: rs ? rs.style.width : null, leftCollapsed: !!app.workspace.leftSplit.collapsed }; })()`,
			);
		}
		await sleep(SETTLE_MS);
		await captureEntryWithSettings(entry, deps);
	} catch (e) {
		captureError = e;
		throw e;
	} finally {
		if (stubsDetection) {
			await deps.cdp
				.evaluate(
					`(() => { const p = app.plugins.plugins["agent-console"]; const prior = p.__acCaptureDetectPrior; if (!prior) return false; for (const m of Object.keys(prior)) { if (prior[m].own) p[m] = prior[m].fn; else delete p[m]; } delete p.__acCaptureDetectPrior; p.clearAgentDetectionCache?.(); return true; })()`,
				)
				.catch(() => {});
		}
		if (layoutPrior) {
			await deps.cdp
				.evaluate(
					`(() => { const prior = ${JSON.stringify(layoutPrior)}; const rs = document.querySelector(".workspace-split.mod-right-split"); if (rs && prior.width !== null) rs.style.width = prior.width; if (!prior.leftCollapsed && app.workspace.leftSplit.collapsed) app.workspace.leftSplit.expand(); return true; })()`,
				)
				.catch(() => {});
		}
		if (whatsNewArmed) {
			await deps.cdp
				.evaluate(
					`(async () => { const p = app.plugins.plugins["agent-console"]; const prior = p.__acCaptureWhatsNewPrior; if (!prior) return false; delete p.__acCaptureWhatsNewPrior; p.manifest.version = prior.version; await p.settingsService.updateSettings({ lastSeenVersion: prior.lastSeen ?? undefined }); return true; })()`,
					{ awaitPromise: true },
				)
				.catch(() => {});
		}
		if (typeof agentSnapshot === "string") {
			// Not swallowed: a failed restore would leave later entries
			// launching agents with another entry's command or env.
			await deps.cdp
				.evaluate(
					`(async () => { await app.plugins.plugins["agent-console"].settingsService.updateSettings(JSON.parse(${JSON.stringify(agentSnapshot)})); return true; })()`,
					{ awaitPromise: true },
				)
				.catch((e: unknown) => {
					agentRestoreError = e;
				});
			// The restore can throw when it did land: the legacy CLI drops a
			// response, and the settings writer commits in memory before its
			// disk write. Read the agent settings back, once more if the first
			// read doesn't match, and fail only if they differ. Say so when
			// they match: the vault's data.json may still hold the entry's values.
			if (agentRestoreError !== undefined) {
				const readBack = () => deps.cdp.evaluate<string>(agentStateExpression(deps, true)).catch(() => undefined);
				let now = await readBack();
				if (now !== agentSnapshot) now = await readBack();
				if (now === agentSnapshot) {
					deps.warn?.(`"${entry.name}": restoring the agent settings reported an error (${errorText(agentRestoreError)}), but they read back as restored; continuing`);
					agentRestoreError = undefined;
				}
			}
		}
		if (prior) {
			await deps.cdp
				.evaluate(
					`(async () => { await app.plugins.plugins["agent-console"].settingsService.updateSettings(${JSON.stringify(prior)}); return true; })()`,
					{ awaitPromise: true },
				)
				.catch(() => {});
		}
		if (agentRestoreError !== undefined) {
			const restore = `couldn't restore the agent settings after "${entry.name}": ${errorText(agentRestoreError)}`;
			// eslint-disable-next-line no-unsafe-finally -- the restore failure must reach the run report
			throw new AgentRestoreError(captureError === undefined ? restore : `${errorText(captureError)}; also ${restore}`, entry.name, { cause: agentRestoreError });
		}
	}
}

/** An error's message, or the value as text. */
function errorText(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

/** Fail the entry unless the page renders at `want` (the viewport override took). */
async function assertPageViewport(entry: ManifestEntry, deps: OrchestratorDeps, want: { width: number; height: number }): Promise<void> {
	const got = await deps.cdp.evaluate<unknown>(`/*__acViewport*/ [window.innerWidth, window.innerHeight]`);
	const [w, h] = Array.isArray(got) ? (got as unknown[]) : [];
	if (w !== want.width || h !== want.height) {
		throw new Error(`"${entry.name}": the page renders at ${String(w)}×${String(h)}, expected ${want.width}×${want.height}`);
	}
}

async function captureEntryWithSettings(
	entry: ManifestEntry,
	deps: OrchestratorDeps,
): Promise<void> {
	// v2: animation entries take a dedicated multi-frame capture+encode path.
	if (entry.animation) {
		await ensureMainWindowActive(deps);
		await captureAnimationEntry(entry, deps);
		return;
	}

	// I187: Obsidian 1.13 declarative settings open in a standalone window the
	// main-window capture path can't reach. This branch drives + captures that
	// window via activeWindow/activeDocument + screencapture -R.
	// The isolated driver also routes entries that only set openSettings:
	// on Obsidian 1.13+ settings open in their own window, which the
	// main-page path can't capture. The legacy driver keeps today's routing.
	if (
		entry.captureMode === "settings-window" ||
		(deps.cdp.isolated === true && isSettingsPathEntry(entry))
	) {
		await captureSettingsWindowEntry(entry, deps);
		return;
	}

	// 0. Screen-capture mode (legacy driver): pin the real OS window to a
	// fixed size/position BEFORE driving any UI. screencapture grabs the real
	// window region, so the window must be a known, reproducible size — and
	// pinned before the menu opens, since resizing afterward would dismiss it
	// and reflow the layout.
	const isolated = deps.cdp.isolated === true;
	const screenMode =
		!isolated && (entry.captureMode === "screen" || entry.captureMode === "screen-window");
	// Isolated (PR 2c): the popover is a DOM `.menu` (the fixtures turn native
	// menus off), captured from the page and cropped by cropSelectors.
	const pageMenu = isolated && entry.captureMode === "screen";
	// Isolated: the framed hero, captured from the page at the hero viewport
	// with traffic lights drawn by the frame (the page has no window chrome).
	const pageHero = isolated && entry.captureMode === "screen-window";

	if (screenMode && entry.captureMode === "screen") {
		// Bottom-align a fixed-size window within the display work area so
		// Obsidian flips popover menus UPWARD (over the transcript), keeping the
		// whole menu inside the captured window region. A top/middle position
		// leaves room below and the menu opens downward off the window edge.
		const wa = await deps.cdp.getWorkArea();
		await deps.cdp.setWindowBounds({
			x: wa.x + 60,
			y: wa.y + wa.height - SCREEN_CAPTURE_WINDOW.height - 10,
			width: SCREEN_CAPTURE_WINDOW.width,
			height: SCREEN_CAPTURE_WINDOW.height,
		});
		await sleep(SETTLE_MS);
		// I13: float the fixtures window above the daily-driver for the whole
		// capture (restored in the finally below). screencapture composites the
		// topmost window at the region; the daily-driver window hosting this
		// agent session stays OS-focused, so a focus()/raise loses the z-order
		// race — only alwaysOnTop wins it. The native Menu popup renders above
		// the floated window (verified), so popover shots capture correctly.
		await deps.cdp.setWindowAlwaysOnTop(true);
	} else if (screenMode && entry.captureMode === "screen-window") {
		// Full-window framed hero: capture the REAL OS window (real macOS chrome)
		// as-is — no popover, no bottom-align. Clear any stale device-metrics
		// override first (a leftover setDeviceMetricsOverride from a prior run
		// makes the renderer smaller than the OS window, so screencapture would
		// include desktop bleed on the right/bottom). Pin to a reproducible size,
		// then float + focus so the capture composites the fixtures window with
		// ACTIVE (colored) traffic lights, above the daily-driver.
		await deps.cdp.clearViewport();
		const wa = await deps.cdp.getWorkArea();
		await deps.cdp.setWindowBounds({
			x: wa.x + 40,
			y: wa.y + 40,
			width: Math.min(SCREEN_WINDOW_HERO.width, wa.width - 80),
			height: Math.min(SCREEN_WINDOW_HERO.height, wa.height - 80),
		});
		await sleep(SETTLE_MS);
		await deps.cdp.setWindowAlwaysOnTop(true);
		await deps.cdp.focusWindow();
	}

	let heroViewport = false;
	let captureError: unknown;
	let viewportError: unknown;
	// Image px per CSS px of a page-captured hero, for its traffic lights.
	let lightsScale: number | undefined;
	try {
		// 0.1 Isolated hero: render at the hero size before anything is
		// driven, so the layout never reflows mid-entry. Put back in finally.
		if (pageHero) {
			heroViewport = true;
			await deps.cdp.setViewport(SCREEN_WINDOW_HERO.width, SCREEN_WINDOW_HERO.height, deps.devicePixelRatio);
		}

		// 0.25 Per-entry plugin settings are applied by captureEntry, around
		// every capture path.

		// 0.4 Close a settings window left open: Obsidian opens one after the
		// vault-trust click on a fresh (isolated) launch, and an entry may leave
		// one behind. While another window is active, Obsidian mounts every
		// Modal, prompt and Notice into it (activeDocument), off the captured page.
		await ensureMainWindowActive(deps);

		// 0.5 Dismiss any leftover Obsidian modal from a prior capture so this shot
		// starts clean. A modal opened by an earlier entry (e.g. confirm-close via
		// forceCloseConfirm, or settings-import) is an APP modal that survives the
		// setup.sh plugin reload and would overlap this shot. Shots that need a
		// modal open their own later in the flow, so clearing leftovers here is safe.
		await deps.cdp.evaluate(
			`(() => { let n = 0; document.querySelectorAll(".modal-container").forEach((m) => { const b = m.querySelector(".modal-close-button"); if (b) { b.click(); } else { m.remove(); } n++; }); return n; })()`,
		);
		// 0.6 Close any DOM menu a prior shot left open (a nativeMenus-off
		// dropdown survives the plugin reload, like a modal). Shots that need a
		// menu open their own later in the flow.
		await deps.cdp.evaluate(
			`(() => { const ms = document.querySelectorAll(".menu"); ms.forEach((m) => m.remove()); return ms.length; })()`,
		);

		// 1. Mobile emulation (before any UI driving)
		if (entry.mobile) {
			await deps.cdp.setMobileEmulation(true);
		}

		// 1b. Per-entry agent override: set the default agent so the session
		// opened below (clickRibbon/openChatView) connects with it. The
		// slash-command shots use Gemini CLI (its public command set) rather than
		// the default Claude Code, whose internal toolbox build leaks internal
		// slash commands. Set live on the settings object; captureEntry restores
		// it after the entry.
		if (entry.agentId) {
			await deps.cdp.evaluate(
				`(() => { const s = app.plugins.plugins["agent-console"].settings; s.defaultAgentId = ${JSON.stringify(entry.agentId)}; return s.defaultAgentId; })()`,
			);
		}

		// 1b. Force a perpetual "connecting" session for the queue-next-message
		// shot: rewrite the default agent's command so its process never completes
		// the ACP handshake. A message sent into a connecting session is held in
		// the LOCKED composer (queue-of-one, #82 Decision 9) — the subject of that
		// shot. Runs before clickRibbon so the first tab connects to the hung
		// command. captureEntry restores the real command after the entry.
		if (entry.initialState?.forceConnectingHold) {
			await deps.cdp.evaluate(
				`(() => { const s = app.plugins.plugins["agent-console"].settings; const id = s.defaultAgentId; const all = [s.claude, s.codex, s.gemini, s.kiro, ...(s.customAgents || [])]; for (const a of all) { if (a && a.id === id) { a.command = "sleep"; a.args = ["86400"]; } } return id; })()`,
			);
		}

		// 1b-bis. Rewrite one agent's launch settings (args / Kiro engine) before
		// the panel opens, so the first tab launches with them. Drives the
		// kiro-v3-header-fallback shot (V3 + `--agent` naming a missing agent).
		// An unknown id is a hard error: a silently ignored override would shoot
		// the ordinary header. captureEntry restores the agent config after the entry.
		const agentOverride = entry.initialState?.agentOverride;
		if (agentOverride) {
			const applied = await deps.cdp.evaluate(
				`(() => { const s = app.plugins.plugins["agent-console"].settings; const all = [s.claude, s.codex, s.gemini, s.kiro, ...(s.customAgents || [])]; const a = all.find((x) => x && x.id === ${JSON.stringify(agentOverride.id)}); if (!a) return false; const args = ${JSON.stringify(agentOverride.args ?? null)}; const engine = ${JSON.stringify(agentOverride.engine ?? null)}; if (args) a.args = args; if (engine) a.engine = engine; return true; })()`,
			);
			if (applied !== true) {
				throw new Error(
					`agentOverride: "${entry.name}" — no configured agent with id ${agentOverride.id}`,
				);
			}
		}

		// 1c. Disable native menus so an Obsidian Menu popover renders as a
		// window-capturable DOM `.menu` (not an OS popup that screen-mode would
		// need). Mirrors the forceTabStates path. Not restored: the fixtures
		// vault ships with nativeMenus off (appearance.json).
		if (entry.initialState?.disableNativeMenus) {
			await deps.cdp.evaluate(
				`app.vault.setConfig("nativeMenus", false)`,
			);
		}

		// 2. Initial state
		if (entry.initialState?.openNote) {
			const notePath = entry.initialState.openNote;
			await deps.cdp.evaluate(
				`app.workspace.openLinkText("${notePath}", "", false)`,
			);
		}
		if (entry.initialState?.openNotes?.length) {
			// Reset the editor area first so tabs are deterministic regardless of
			// any pre-existing note/base leaves (the manual recipe's "reset editor
			// leaves" — otherwise a stale tab from a prior state duplicates).
			await deps.cdp.evaluate(
				`(() => { app.workspace.getLeavesOfType("markdown").forEach((l) => l.detach()); app.workspace.getLeavesOfType("bases").forEach((l) => l.detach()); return true; })()`,
			);
			// Open multiple editor tabs: the first replaces the active leaf, each
			// subsequent opens in a NEW tab (background editor tabs beside the
			// active note — e.g. the hero's Weekly review + Reading list dashboard).
			const notes = entry.initialState.openNotes;
			for (let n = 0; n < notes.length; n++) {
				const where = n === 0 ? "false" : '"tab"';
				await deps.cdp.evaluate(
					`app.workspace.openLinkText(${JSON.stringify(
						notes[n],
					)}, "", ${where})`,
				);
				await sleep(SETTLE_MS);
			}
		}
		if (entry.initialState?.openSettings) {
			// Settings-surface shots (e.g. the Default-agent dropdown): open the
			// settings modal on the named plugin tab. No chat panel is involved.
			const tabId = entry.initialState.openSettings;
			await deps.cdp.evaluate(
				`(() => { app.setting.open(); app.setting.openTabById(${JSON.stringify(
					tabId,
				)}); return true; })()`,
			);
			await sleep(SETTLE_MS);
			// The tab content paints async — wait for the target <select> to exist
			// before driving it (if this shot opens one).
			if (entry.initialState.openNativeSelect) {
				await deps.cdp.waitForElement(
					entry.initialState.openNativeSelect,
					HOVER_TOOLTIP_TIMEOUT_MS,
				);
			}
		}
		// Neutralize the live update check so shots are deterministically pill-free
		// regardless of the published release vs studio's installed version, or
		// GitHub API availability at capture time. Default: stub checkForUpdates()
		// to false so the ChatPanel mount effect resolves "no update" without a
		// network fetch. `forceUpdateAvailable: true` opts a shot back into the pill
		// (only the update-pill shot does). MUST run BEFORE clickRibbon/openChatView
		// so the freshly-mounted ChatPanel reads the stub on its first effect pass.
		{
			const forceUpdate = entry.initialState?.forceUpdateAvailable === true;
			await deps.cdp.evaluate(
				`(() => { app.plugins.plugins["agent-console"].checkForUpdates = async () => ${forceUpdate}; return ${forceUpdate}; })()`,
			);
		}
		if (entry.initialState?.forceGettingStarted) {
			const { defaultAgentId, detectedAgentIds } =
				entry.initialState.forceGettingStarted;
			await deps.cdp.evaluate(
				`(() => { const p = app.plugins.plugins["agent-console"]; const det = ${JSON.stringify(
					detectedAgentIds,
				)}; p.probeInstalledAgents = async (onResult) => { for (const id of det) onResult?.(id, true); return new Set(det); }; p.probeCliOnly = async () => new Set(); p.probeNode = async () => true; p.probePathMissing = async () => new Map(); p.settings.defaultAgentId = ${JSON.stringify(
					defaultAgentId,
				)}; p.clearAgentDetectionCache?.(); return true; })()`,
			);
		}
		if (entry.initialState?.clickRibbon) {
			// v1.1.0 restores the panel + tabs on plugin reload
			// (restoreTabsOnStartup), and the ribbon is a TOGGLE: clicking it
			// when the panel is already open closes it, and a click racing the
			// restore is unreliable (I08). Detach any existing chat-view leaves,
			// then open the panel via its command — a deterministic open, not a
			// toggle.
			await deps.cdp.evaluate(
				`app.workspace.detachLeavesOfType(${VIEW_JSON})`,
			);
			await deps.cdp.executeCommand("agent-console:open-chat-view");
		}
		if (entry.initialState?.openChatView) {
			await deps.cdp.executeCommand("agent-console:open-chat-view");
		}
		await applyLayoutOverrides(entry, deps);
		// A fixed title for the entry's chat tab, which the header shows.
		// Applied before a hover, and after the steps that can open or
		// activate another tab (3c-septies below); read back before the
		// capture. A custom label blocks later automatic labels (an AI
		// title arriving late).
		// The tab is the entry's own: tabLabel needs clickRibbon, which
		// detaches the previous panel.
		const tabLabel = entry.initialState?.tabLabel;
		const applyTabLabel = async (): Promise<void> => {
			if (tabLabel === undefined) return;
			await deps.cdp
				.waitForElement(`.agent-client-tab, .agent-client-tab-rail-key`, HOVER_TOOLTIP_TIMEOUT_MS)
				.catch(() => {});
			const labeled = await deps.cdp.evaluate<boolean>(
				`(() => { const tm = ${CHAT_VIEW}?.tabManagerRef; const id = tm && tm.activeTabId; if (!id) return false; tm.setTabLabel(id, ${JSON.stringify(tabLabel)}, true); return true; })()`,
			);
			if (labeled !== true) {
				throw new Error(`tabLabel: "${entry.name}" — no active chat tab to label`);
			}
		};
		// Guard the quick-prompt scan/cache race (QP-I26): force a fresh
		// library rescan so prompts reflect their current frontmatter labels
		// (a prompt scanned before its frontmatter is cached falls back to its
		// filename, dropping the emoji label + new-tab marker). Awaited so the
		// popup/chip render sees the reconciled prompts. Remove once QP-I26 is
		// fixed.
		if (entry.initialState?.rescanQuickPrompts) {
			await deps.cdp.evaluate(
				`(async () => { const p = app.plugins.plugins["agent-console"]; if (p && p.quickPromptLibrary) { await p.quickPromptLibrary.rescan(); } return true; })()`,
				{ awaitPromise: true },
			);
		}
		if (entry.initialState?.hoverSelector) {
			// A tooltip built from the chat's title shows the fixed one.
			await applyTabLabel();
			await deps.cdp.hoverElement(entry.initialState.hoverSelector);
			// Obsidian's native tooltip renders after a show-delay; wait for the
			// real .tooltip element rather than relying on the blind SETTLE_MS,
			// which races the delay and yields a tooltip-less capture (I06; same
			// "wait on a signal, not a sleep" lesson as I01).
			await deps.cdp.waitForElement(".tooltip", HOVER_TOOLTIP_TIMEOUT_MS);
			// The tooltip fades in; capturing mid-fade made ribbon-icon vary
			// run to run (570–805 colors). Wait in the page for its animations
			// to finish (bounded, so a looping animation can't hang the run).
			await deps.cdp
				.evaluate(
					`(async () => { const t = document.querySelector(".tooltip"); if (!t) return false; const done = Promise.all(t.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))); await Promise.race([done, new Promise((r) => setTimeout(r, ${TOOLTIP_SETTLE_MAX_MS}))]); return getComputedStyle(t).opacity; })()`,
					{ awaitPromise: true },
				)
				.catch(() => {});
		}

		// 3. Send prompt(s). `prompts` (multi-tab) takes precedence over a single
		// `promptFile`. Each prompt after the first opens a new session tab so the
		// right panel shows a multi-session tab bar. Selectors are scoped to the
		// visible tab panel — inactive panels are display:none and carry their own
		// hidden textarea/buttons that must not be targeted.
		const promptFiles =
			entry.prompts ?? (entry.promptFile ? [entry.promptFile] : []);
		for (let i = 0; i < promptFiles.length; i++) {
			if (i > 0) {
				await deps.cdp.executeCommand("agent-console:new-chat");
				await deps.cdp.waitForElement(
					`${ACTIVE_PANEL} textarea.agent-client-chat-input-textarea`,
				);
			}
			const promptPath = path.join(
				deps.fixtureRoot,
				"prompts",
				promptFiles[i],
			);
			const content = deps.readFile(promptPath, "utf-8");
			const escaped = content
				.replace(/\\/g, "\\\\")
				.replace(/`/g, "\\`")
				.replace(/\$/g, "\\$");
			// Set the active tab's textarea via the native value setter so React's
			// controlled input picks up the change, then dispatch input.
			await deps.cdp.evaluate(
				`(() => {
				const ta = Array.from(document.querySelectorAll('textarea.agent-client-chat-input-textarea')).find((t) => t.offsetParent !== null);
				if (!ta) return false;
				const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
				setter.call(ta, \`${escaped}\`);
				ta.dispatchEvent(new Event('input', { bubbles: true }));
				return true;
			})()`,
			);
			await deps.cdp.waitForElement(
				`${ACTIVE_PANEL} .agent-client-chat-send-button:not(.agent-client-disabled)`,
			);
			await deps.cdp.clickElement(
				`${ACTIVE_PANEL} .agent-client-chat-send-button`,
			);
			// Await the response only on the final (screenshotted) tab, and only in
			// WINDOW mode; earlier tabs get their title from the sent message and
			// need not finish streaming. Screen-mode popover shots handle
			// send-button idle separately, immediately before the capture (I09):
			// a popover does not need the assistant response (the dropdown is
			// populated at the ACP handshake, before inference), and the connect
			// turn may end WITHOUT ever streaming an assistant message — requiring
			// the assistant element here would hang the capture.
			if (
				i === promptFiles.length - 1 &&
				entry.captureMode !== "screen"
			) {
				// v1.1.0 added a "Connecting…/Sending…" handshake before the
				// stream begins, during which the loading indicator is still
				// hidden. Waiting only for the hidden state (I01) resolves
				// prematurely in that phase and captures an empty transcript
				// (I07). Two-phase: first wait for the assistant response element
				// to appear (proves the stream began, past Connecting — and it
				// persists, so no fast-stream race), then for the loading
				// indicator to hide (proves streaming finished).
				if (entry.awaitSelector) {
					// Mid-turn PAUSED-state shots (e.g. a file-edit permission
					// card): the turn blocks on user input and never reaches
					// "response complete", so the two-phase completion wait below
					// would hang on the loading indicator that stays visible while
					// paused. Wait for the awaited element (scoped to the active
					// panel) instead — it is the subject of the shot, and the
					// mustShow assert re-checks it is inside the crop.
					await deps.cdp.waitForElement(
						`${ACTIVE_PANEL} ${entry.awaitSelector}`,
						RESPONSE_TIMEOUT_MS,
					);
				} else {
					await deps.cdp.waitForElement(
						`${ACTIVE_PANEL} .agent-client-message-renderer.agent-client-message-assistant`,
						RESPONSE_TIMEOUT_MS,
					);
					await deps.cdp.waitForElement(
						`${ACTIVE_PANEL} .agent-client-loading-indicator.agent-client-hidden`,
						RESPONSE_TIMEOUT_MS,
					);
				}
			}
		}

		// 3b. Hide chrome that isn't the subject of this shot (e.g. the chat
		// composer for a transcript-focused capture) so the window can be sized
		// tight without the hidden element forcing scroll overflow. Done before
		// the settle/scroll so the layout reflows before the screenshot, and
		// again at 3z for elements later steps create. A hidden element's text
		// is invisible to the cleanliness check, so don't hide what
		// forbiddenText must see.
		if (entry.hideSelectors?.length) {
			const selectors = JSON.stringify(entry.hideSelectors);
			await deps.cdp.evaluate(
				`(() => { for (const s of ${selectors}) { document.querySelectorAll(s).forEach((el) => { el.style.display = "none"; }); } return true; })()`,
			);
		}

		// 3c. Type a draft into the active composer WITHOUT sending, so the shot
		// shows the input box populated with its context-note pill(s) and example
		// text instead of an empty placeholder. A leading suggestion trigger
		// (`!` quick-prompt, `/` slash, `@` mention) opens the matching dropdown.
		// Extracted to a closure because the restoreSessions path must draft AFTER
		// it activates the restored tab (3c-septies) — typing here would land on
		// the transient auto tab that restore then replaces.
		const typeDraftIntoActiveComposer = async (
			raw: string,
		): Promise<void> => {
			const draft = raw
				.replace(/\\/g, "\\\\")
				.replace(/`/g, "\\`")
				.replace(/\$/g, "\\$");
			await deps.cdp.evaluate(
				`(() => {
				const ta = Array.from(document.querySelectorAll('textarea.agent-client-chat-input-textarea')).find((t) => t.offsetParent !== null);
				if (!ta) return false;
				ta.focus();
				const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
				setter.call(ta, "");
				ta.dispatchEvent(new Event('input', { bubbles: true }));
				document.execCommand('insertText', false, \`${draft}\`);
				return true;
			})()`,
			);
			if (/^[!/@]/.test(raw)) {
				await deps.cdp
					.waitForElement(
						`${ACTIVE_PANEL} .agent-client-mention-dropdown`,
						HOVER_TOOLTIP_TIMEOUT_MS,
					)
					.catch(() => {});
			}
		};
		// Draft now only when NOT restoring sessions; the restore path drafts
		// after it activates the chosen tab (3c-septies).
		if (
			entry.draftMessage &&
			!entry.initialState?.restoreSessions?.titles?.length
		) {
			await typeDraftIntoActiveComposer(entry.draftMessage);
		}

		// 3c-bis. Run arbitrary Obsidian commands to open command-driven UI the
		// pipeline can't otherwise reach: the native command palette
		// (command-palette:open), the New-chat-with-agent picker
		// (agent-console:new-chat-with-agent), or extra new-chat tabs
		// (agent-console:new-chat) to populate the tab-list dropdown. BEFORE
		// clickSelector so seeded tabs exist when the chevron is clicked.
		if (entry.initialState?.runCommands?.length) {
			// When a panel was opened, wait for its tab bar to mount before running
			// commands.
			if (
				entry.initialState.clickRibbon ||
				entry.initialState.openChatView
			) {
				await deps.cdp
					.waitForElement(
						`${ACTIVE_PANEL} .agent-client-tab`,
						HOVER_TOOLTIP_TIMEOUT_MS,
					)
					.catch(() => {});
			}
			const TAB_SELECTOR = ".agent-client-tab";
			for (const cmd of entry.initialState.runCommands) {
				if (cmd === "agent-console:new-chat") {
					// Seeding (tab-status-dropdown): new-chat silently no-ops when
					// fired against a freshly-opened, not-yet-ready panel, leaving a
					// single tab. Re-fire until the tab count actually increases
					// (signal-based, not a blind settle) — the panel becomes ready
					// within ~3s and the first effective fire adds the tab.
					const before = await deps.cdp
						.evaluate<number>(
							`document.querySelectorAll(${JSON.stringify(TAB_SELECTOR)}).length`,
						)
						.catch(() => 0);
					for (let attempt = 0; attempt < 8; attempt++) {
						await deps.cdp.executeCommand(cmd);
						await sleep(SETTLE_MS);
						const now = await deps.cdp
							.evaluate<number>(
								`document.querySelectorAll(${JSON.stringify(TAB_SELECTOR)}).length`,
							)
							.catch(() => before);
						if (now > before) break;
					}
				} else {
					await deps.cdp.executeCommand(cmd);
					await sleep(SETTLE_MS);
				}
			}
		}
		// 3c-quater. Seed an exact labeled tab set with forced visual states so the
		// tab-list dropdown shows the full glyph legend (● ◐ △ ✕ ○). Real ACP
		// sessions can't be coerced into all five states at once, so disable native
		// menus — making the chevron dropdown a DOM `.menu` that window capture sees
		// and that opens regardless of OS focus (sidesteps the I13/I15 native-popup
		// wall) — then drive the view's tabManagerRef directly. Runs after the panel
		// is open and BEFORE clickSelector opens the chevron.
		let assertForcedTabStates: (() => Promise<void>) | null = null;
		if (entry.initialState?.forceTabStates?.length) {
			const specs = entry.initialState.forceTabStates;
			const VIEW =
				`app.workspace.getLeavesOfType(${VIEW_JSON})[0]?.view`;
			// Wait for the panel's initial tab to mount – a strip tab, or a key
			// on the vertical tab rail (initialState.pluginSettings tabDisplay).
			await deps.cdp
				.waitForElement(
					`.agent-client-tab, .agent-client-tab-rail-key`,
					HOVER_TOOLTIP_TIMEOUT_MS,
				)
				.catch(() => {});
			// DOM menu (not OS popup) so the dropdown is window-capturable.
			await deps.cdp.evaluate(
				`app.vault.setConfig("nativeMenus", false)`,
			);
			// Agent id to clone for the seeded tabs + the initial auto-labeled tab
			// to drop once the seeded set exists.
			const agentId = await deps.cdp
				.evaluate<string>(`${VIEW}.tabManagerRef.tabs[0].agentId`)
				.catch(() => null);
			const initialTabId = await deps.cdp
				.evaluate<string>(`${VIEW}.tabManagerRef.tabs[0].tabId`)
				.catch(() => null);
			if (agentId && initialTabId) {
				// addTab appends one labeled tab per spec; React flushes between
				// awaited evaluate calls.
				for (const s of specs) {
					await deps.cdp.evaluate(
						`${VIEW}.tabManagerRef.addTab(${JSON.stringify(agentId)}, ${JSON.stringify(s.label)})`,
					);
					await sleep(SETTLE_MS);
				}
				// Drop the initial auto-labeled tab; active reassigns to the first
				// seeded tab, so its checkmark sits on the leading (ready) entry.
				await deps.cdp.evaluate(
					`${VIEW}.tabManagerRef.removeTab(${JSON.stringify(initialTabId)})`,
				);
				await sleep(SETTLE_MS);
				// Force each seeded tab's visual state, in declared order.
				const ids = JSON.parse(
					(await deps.cdp.evaluate<string>(
						`JSON.stringify(${VIEW}.tabManagerRef.tabs.map((t) => t.tabId))`,
					)) ?? "[]",
				) as string[];
				const force = (i: number) =>
					deps.cdp.evaluate(
						`${VIEW}.tabManagerRef.setTabState(${JSON.stringify(ids[i])}, ${JSON.stringify(specs[i].state)})`,
					);
				for (let i = 0; i < specs.length && i < ids.length; i++) {
					await force(i);
					await sleep(SETTLE_MS / 2);
				}
				// Activate the first (ready) tab so the dropdown checkmark sits on a
				// coherent active session rather than the disconnected one (addTab
				// activates each new tab, leaving the last-added one active).
				if (ids.length) {
					await deps.cdp.evaluate(
						`${VIEW}.tabManagerRef.setActiveTab(${JSON.stringify(ids[0])})`,
					);
					await sleep(SETTLE_MS / 2);
				}
				// Each seeded tab starts its own agent session. A session that
				// finishes connecting after its tab was forced makes the live panel
				// re-derive its state and report "ready" over the forced one (two
				// isolated runs lost stoppedUnseen and error this way). Read the
				// states back and re-force any that changed until they hold for
				// several reads in a row, and fail the entry if they never do.
				let stable = 0;
				let mismatches: { index: number; message: string }[] = [];
				const deadline = Date.now() + FORCED_TAB_STATE_TIMEOUT_MS;
				for (;;) {
					mismatches = forcedTabStateMismatches(
						specs,
						ids,
						await readForcedTabStates(deps, VIEW),
					);
					if (mismatches.length === 0) {
						if (++stable >= FORCED_TAB_STATE_STABLE_READS) break;
					} else {
						stable = 0;
						if (Date.now() >= deadline) {
							throw new Error(
								`forceTabStates: ${mismatches.map((m) => m.message).join("; ")} after ${FORCED_TAB_STATE_TIMEOUT_MS / 1000}s of re-forcing`,
							);
						}
						for (const m of mismatches) await force(m.index);
					}
					await sleep(FORCED_TAB_STATE_POLL_MS);
				}
				// Checked again just before capture, after the tab list opens.
				assertForcedTabStates = async () => {
					const lost = forcedTabStateMismatches(
						specs,
						ids,
						await readForcedTabStates(deps, VIEW),
					);
					if (lost.length) {
						throw new Error(
							`forceTabStates: ${lost.map((m) => m.message).join("; ")} when the shot was due`,
						);
					}
				};
			}
		}
		// 3c-quater-bis. Fire an obsidian://agent-console link through the
		// plugin's own URI handler (#323 shot): opens the link-origin tab with its
		// banner and the staged prompt, exactly as a clicked link would.
		if (entry.initialState?.fireQuickPromptUri) {
			await deps.cdp.evaluate(
				`(async () => { await app.plugins.plugins["agent-console"].handleQuickPromptUri(${JSON.stringify(entry.initialState.fireQuickPromptUri)}); return true; })()`,
			);
			await deps.cdp
				.waitForElement(
					`${ACTIVE_PANEL} .agent-client-link-origin-banner`,
					HOVER_TOOLTIP_TIMEOUT_MS,
				)
				.catch(() => {});
			// The link's tab starts its own agent. With no prompts, nothing
			// else waits for it, so a connecting tab would be captured: wait
			// on awaitSelector (e.g. the toolbar's dropdowns, shown once the
			// session is up) when the entry sets one.
			if (entry.awaitSelector && promptFiles.length === 0) {
				await deps.cdp.waitForElement(
					`${ACTIVE_PANEL} ${entry.awaitSelector}`,
					RESPONSE_TIMEOUT_MS,
				);
			}
			await sleep(SETTLE_MS);
		}
		// 3c-quater-ter. Kiro V3 MCP failure notice (S4 shot): inject a status
		// snapshot with the listed servers failed, keyed to the active tab's
		// viewId (the notice reads its own tab's status), then open Details.
		if (entry.initialState?.forceMcpFailures?.length) {
			const servers = entry.initialState.forceMcpFailures.map((f) => ({
				name: f.name,
				status: "failed",
				failedAuthorization: false,
				...(f.message !== undefined && { errorMessage: f.message }),
			}));
			await deps.cdp.evaluate(
				`(() => { const v = app.workspace.getLeavesOfType(${VIEW_JSON})[0]?.view; const mgr = app.plugins.plugins["agent-console"].mcpAuthManager; if (!v || !mgr) return false; mgr.handleEvent(v.tabManagerRef.activeTabId, { kind: "status_snapshot", sessionId: "screenshot-mcp-failures", servers: ${JSON.stringify(servers)} }); return true; })()`,
			);
			await deps.cdp
				.waitForElement(
					`${ACTIVE_PANEL} .agent-client-mcp-failure-notice`,
					HOVER_TOOLTIP_TIMEOUT_MS,
				)
				.catch(() => {});
			await deps.cdp.evaluate(
				`(() => { document.querySelectorAll(".agent-client-mcp-failure-notice details").forEach((d) => { d.open = true; }); return true; })()`,
			);
			await sleep(SETTLE_MS);
		}
		// 3c-quinquies-pre. Restore saved sessions into tabs, building a
		// multi-session tab bar where each restored tab carries its own seeded
		// transcript (the deterministic alternative to live `prompts`). Each
		// restore opens the session-history modal and clicks that session's restore
		// icon, which appends a NEW tab bound to the session and loads its messages
		// (verified 2026-06-30: restore appends + activates a tab; the tab label is
		// the session title). After restoring, drop the initial auto-labeled tab
		// and activate the session at `activeIndex` so its transcript is the
		// visible panel. The entry-level `awaitSelector` (e.g. ".mermaid svg") is
		// honored here so an async-rendered element (Mermaid renders on mount but
		// not synchronously — N1) is present before capture.
		await restoreSessionsIntoTabs(entry, deps);

		// 3c-septies. Draft into the RESTORED active composer (see the 3c
		// helper). Runs after the restore loop so a `!`/`/`/`@` draft opens its
		// suggestion popup on the correct restored tab, not the transient auto
		// tab that restore replaced.
		if (
			entry.draftMessage &&
			entry.initialState?.restoreSessions?.titles?.length
		) {
			await typeDraftIntoActiveComposer(entry.draftMessage);
		}
		// After a second prompt, a new-chat command and a quick-prompt link,
		// which can each leave another tab active.
		await applyTabLabel();

		// 3c-quinquies. Surface the ConfirmCloseModal for the confirm-close shot.
		// The modal is reachable only through the panel's private Cmd+W handler
		// (handleCloseRequest → shouldConfirmClose → ConfirmCloseModal): there is no
		// command and a focused Cmd+W can't be synthesized reliably. Call the live
		// view's handler AFTER forceTabStates has seeded 2+ tabs so the real tab
		// count gates the real modal. The confirm action (leaf.detach) only fires
		// on the user's "Close panel" click, so capturing the open modal is safe.
		if (entry.initialState?.forceCloseConfirm) {
			await deps.cdp.evaluate(
				`(() => { const v = app.workspace.getLeavesOfType(${VIEW_JSON})[0]?.view; if (!v) return false; v.handleCloseRequest(); return true; })()`,
			);
			await deps.cdp.waitForElement(".modal", HOVER_TOOLTIP_TIMEOUT_MS);
		}
		// 3c-sexies. Surface the ConfirmBulkCloseModal for the confirm-bulk-close
		// shot. Close others is reached through a tab's context menu, which can't
		// be driven reliably here, so call the live view's confirmBulkClose with
		// the summary Close others on the first tab would build: every other tab
		// closes and each can come back with one Reopen. The confirm action only
		// runs on the user's click, so capturing the open modal is safe.
		if (entry.initialState?.forceBulkCloseConfirm) {
			const opened = await deps.cdp.evaluate<boolean>(
				`(() => { const v = app.workspace.getLeavesOfType(${VIEW_JSON})[0]?.view; const tabs = v?.tabManagerRef?.tabs; if (!v || !tabs || tabs.length < 3) return false; const count = tabs.length - 1; v.confirmBulkClose({ count, label: tabs[0].label, kind: "others", orientation: v.plugin.settings.tabDisplay === "vertical" ? "vertical" : "horizontal", reopenable: count, workingHelpers: 0 }, () => {}); return true; })()`,
			);
			if (!opened) {
				throw new Error(
					`forceBulkCloseConfirm needs the panel open with 3+ tabs (seed them with forceTabStates)`,
				);
			}
			await deps.cdp.waitForElement(".modal", HOVER_TOOLTIP_TIMEOUT_MS);
		}
		// 3c-ter. Type a filter into an open input. Default target is the
		// command-palette `.prompt-input`; set `typeQuerySelector` to aim the
		// keystrokes at a different input — e.g. the session-history search box
		// `.agent-client-session-history-search-input`. Works for <input> and
		// <textarea> (the native value setter is chosen per element so React's
		// controlled input picks up the change).
		if (entry.initialState?.typeQuery) {
			const q = entry.initialState.typeQuery
				.replace(/\\/g, "\\\\")
				.replace(/`/g, "\\`")
				.replace(/\$/g, "\\$");
			const inputSel = JSON.stringify(
				entry.initialState.typeQuerySelector ?? ".prompt-input",
			);
			await deps.cdp.evaluate(
				`(() => { const i = document.querySelector(${inputSel}); if (!i) return false; const proto = i.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype; const setter = Object.getOwnPropertyDescriptor(proto, 'value').set; setter.call(i, \`${q}\`); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`,
			);
			await sleep(SETTLE_MS);
		}

		// 3d. Click a selector to open a popover/menu for capture. Fires AFTER
		// prompts — the click target often only renders once the agent session is
		// established (e.g. toolbar dropdowns report modes/models post-handshake).
		if (entry.initialState?.clickSelector) {
			await deps.cdp.waitForElement(
				entry.initialState.clickSelector,
				RESPONSE_TIMEOUT_MS,
			);
			await deps.cdp.clickWithCoords(entry.initialState.clickSelector);
			if (screenMode && entry.captureMode === "screen") {
				// Legacy screen capture: a brief settle lets the popup paint
				// before the screen capture grabs it.
				await sleep(SETTLE_MS);
			} else {
				const waitSel = entry.initialState.waitSelector ?? ".menu";
				await deps.cdp.waitForElement(
					waitSel,
					HOVER_TOOLTIP_TIMEOUT_MS,
				);
			}
		}
		// The forced tab states must still show once the tab list is open.
		if (assertForcedTabStates) await assertForcedTabStates();

		// 3d-ter. Right-click a selector to open a context menu (F15). Window
		// mode: pair with disableNativeMenus so the menu is a DOM `.menu`.
		if (entry.initialState?.contextMenuSelector) {
			await deps.cdp.waitForElement(
				entry.initialState.contextMenuSelector,
				RESPONSE_TIMEOUT_MS,
			);
			await deps.cdp.contextMenuWithCoords(
				entry.initialState.contextMenuSelector,
			);
			await deps.cdp.waitForElement(
				entry.initialState.waitSelector ?? ".menu",
				HOVER_TOOLTIP_TIMEOUT_MS,
			);
		}

		// 3d-bis. Multi-click drive: click each selector in order, waiting for its
		// `waitFor` (or a brief settle) between steps. Used when a shot needs two
		// clicks — e.g. load a saved session from the history modal, then open the
		// shared-links dropdown on the now-active tab.
		if (entry.initialState?.clickSequence?.length) {
			for (const step of entry.initialState.clickSequence) {
				await deps.cdp.waitForElement(
					step.selector,
					RESPONSE_TIMEOUT_MS,
				);
				await deps.cdp.clickWithCoords(step.selector);
				if (step.waitFor) {
					await deps.cdp.waitForElement(
						step.waitFor,
						RESPONSE_TIMEOUT_MS,
					);
				} else {
					await sleep(SETTLE_MS);
				}
			}
		}

		// 3e. Open a native <select>'s option popup for capture (screen-mode
		// settings shots, e.g. the Default-agent dropdown). The popup is an OS
		// window invisible to the renderer and undrivable by synthetic click/CDP
		// input when the fixtures window isn't OS-frontmost (I13/I15). Focus the
		// (already-floated, step 0) fixtures window so the popup surfaces, then
		// open it via the sanctioned showPicker() API (openNativeSelect). Done
		// late so the popup is freshly open when the capture fires.
		if (entry.initialState?.openNativeSelect) {
			await deps.cdp.focusWindow();
			await sleep(SETTLE_MS);
			await deps.cdp.openNativeSelect(
				entry.initialState.openNativeSelect,
			);
			await sleep(SETTLE_MS);
		}

		// 3f. Attach a committed fixture image to the active composer. There is no
		// attach button (entry is paste/drop only), so build a File from the asset
		// and dispatch a synthetic `drop` on the input box. Read the bytes
		// IN-RENDERER (require fs) — passing them through the evaluate expression
		// would exceed the dev:cdp params size limit (L1). A JS-dispatched DragEvent
		// reaches React's onDrop regardless of window focus, unlike CDP Input which
		// is dropped when the fixtures window isn't OS-frontmost (I13/I15). Fires
		// AFTER the connect prompt so the agent's promptCapabilities.image is known
		// and the AttachmentStrip renders an image thumbnail (not a file-link).
		if (entry.attachImage) {
			// Ensure the composer is mounted before the synthetic drop. With no
			// preceding live send (reseeded image shots), attachImage can
			// otherwise race the panel's first render and drop onto nothing.
			await deps.cdp.waitForElement(
				`${ACTIVE_PANEL} .agent-client-chat-input-box`,
				HOVER_TOOLTIP_TIMEOUT_MS,
			);
			await sleep(SETTLE_MS);
			const imgPath = path.join(
				deps.fixtureRoot,
				"assets",
				entry.attachImage,
			);
			await deps.cdp.evaluate(
				`(() => {
				const fs = require('fs');
				const buf = fs.readFileSync(${JSON.stringify(imgPath)});
				const arr = new Uint8Array(buf);
				const file = new File([arr], ${JSON.stringify(entry.attachImage)}, { type: 'image/png' });
				const dt = new DataTransfer();
				dt.items.add(file);
				const box = document.querySelector('${ACTIVE_PANEL} .agent-client-chat-input-box')
					|| document.querySelector('.agent-client-chat-input-box');
				if (!box) return false;
				for (const type of ['dragenter', 'dragover', 'drop']) {
					box.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
				}
				return true;
			})()`,
			);
			// The thumbnail renders after FileReader.readAsDataURL resolves (async);
			// wait for the strip's image element before the assert/capture.
			await deps.cdp.waitForElement(
				`${ACTIVE_PANEL} .agent-client-attachment-preview-thumbnail`,
				HOVER_TOOLTIP_TIMEOUT_MS,
			);
		}

		// 3g. Force-reveal controls the real UI only shows on CSS :hover (e.g. an
		// attachment's remove "x", opacity:0 until item:hover). A JS-dispatched
		// mouseover can't trigger CSS :hover and CDP Input is dropped when the
		// fixtures window isn't OS-frontmost (I13/I15), so the hover state is
		// surfaced declaratively. Runs after attachImage — the target may only
		// exist once an attachment is present.
		if (entry.revealSelectors?.length) {
			const selectors = JSON.stringify(entry.revealSelectors);
			await deps.cdp.evaluate(
				`(() => { for (const s of ${selectors}) { document.querySelectorAll(s).forEach((el) => { el.style.opacity = "1"; el.style.visibility = "visible"; }); } return true; })()`,
			);
		}

		// 3h. Settings-surface driving: collapse `<details>` accordions (by CSS) and
		// expand + scroll a named setting/section into view (by visible text). Used
		// by the settings shots (collapsible-agent-sections, obsidian-system-prompt,
		// settings-working-directory) whose subject sits inside a collapsed accordion
		// and/or below the settings-pane fold. The crop reads getBoundingClientRect
		// at capture time, so an off-screen section must be scrolled into the window.
		if (entry.initialState?.collapseSelectors?.length) {
			const sels = JSON.stringify(entry.initialState.collapseSelectors);
			await deps.cdp.evaluate(
				`(() => { for (const s of ${sels}) { document.querySelectorAll(s).forEach((el) => { const d = el.tagName === "DETAILS" ? el : el.closest("details"); if (d) d.open = false; }); } return true; })()`,
			);
			await sleep(SETTLE_MS);
		}
		if (entry.initialState?.scrollToSettingText) {
			const txt = JSON.stringify(entry.initialState.scrollToSettingText);
			await deps.cdp.evaluate(
				`(() => {
				const sc = document.querySelector(".vertical-tab-content");
				if (!sc) return false;
				const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
				const want = norm(${txt});
				const sections = Array.from(sc.querySelectorAll("details.agent-client-agent-section"));
				let accordion = sections.find((d) => norm(d.querySelector("summary") && d.querySelector("summary").textContent) === want);
				if (accordion) {
					accordion.open = true;
					// Lead with the section heading: align the summary to the top,
					// then nudge up a little so it isn't flush against the edge.
					(accordion.querySelector("summary") || accordion).scrollIntoView({ block: "start", inline: "nearest" });
					sc.scrollTop = Math.max(0, sc.scrollTop - 24);
					return true;
				}
				const item = Array.from(sc.querySelectorAll(".setting-item")).find((it) => { const n = it.querySelector(".setting-item-name"); return n && norm(n.textContent) === want; });
				if (!item) return false;
				item.scrollIntoView({ block: "center", inline: "nearest" });
				return true;
			})()`,
			);
			await sleep(SETTLE_MS);
		}
		// 3z. Hide again, before the settle: steps after 3b (restored or forced
		// tabs, a link's tab) create elements the first pass never saw, and the
		// settle lets the layout reflow before mustShow and the capture.
		if (entry.hideSelectors?.length) {
			const selectors = JSON.stringify(entry.hideSelectors);
			await deps.cdp.evaluate(
				`(() => { /*__acRehide*/ for (const s of ${selectors}) { document.querySelectorAll(s).forEach((el) => { el.style.display = "none"; }); } return true; })()`,
			);
		}

		// 4. Brief settle for UI animations
		await sleep(SETTLE_MS);

		// 4b. For conversations, scroll the active transcript to the top so the
		// capture shows the question and start of the answer, not the streamed tail.
		if (promptFiles.length > 0) {
			if (entry.awaitSelector) {
				// Paused-state shots: the subject (e.g. the permission card) is
				// at the BOTTOM of the transcript — scroll it into view rather
				// than to the top (which would push it off-screen).
				const sel = `${ACTIVE_PANEL} ${entry.awaitSelector}`;
				await deps.cdp.evaluate(
					`(() => { const el = document.querySelector('${sel}'); if (el) el.scrollIntoView({ block: "center" }); return !!el; })()`,
				);
			} else {
				await deps.cdp.evaluate(
					`(() => { const el = document.querySelector('${ACTIVE_PANEL} .agent-client-chat-view-messages'); if (el) el.scrollTop = 0; return !!el; })()`,
				);
			}
			await sleep(SETTLE_MS);
		}

		// 4b-quater. Override displayed input values (visual only). Runs late so
		// the target inputs exist and are scrolled into view. Uses the native
		// value setter WITHOUT dispatching `input`, so it changes only what the
		// shot shows — no onChange/save/reconnect side-effect (e.g. replace the
		// fixtures-hermetic `sleep` Path with the real default command).
		if (entry.initialState?.setInputValues?.length) {
			for (const { selector, value } of entry.initialState
				.setInputValues) {
				await deps.cdp.evaluate(
					`(() => { const els = document.querySelectorAll(${JSON.stringify(
						selector,
					)}); if (!els.length) return false; els.forEach((el) => { const proto = el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype; const setter = Object.getOwnPropertyDescriptor(proto, "value").set; setter.call(el, ${JSON.stringify(
						value,
					)}); }); return true; })()`,
				);
			}
			await sleep(SETTLE_MS);
		}

		// 4b-quinquies. Scroll an exact element to the top of the viewport just
		// before capture (block:"start"). Runs after setInputValues and after any
		// name-based scrollToSettingText, so it wins as the final positioning —
		// used to bring a just-expanded, bottom-of-pane section fully into the
		// captured image before its cropSelector resolves.
		if (entry.initialState?.scrollIntoViewSelector) {
			await deps.cdp.evaluate(
				`(() => { const el = document.querySelector(${JSON.stringify(
					entry.initialState.scrollIntoViewSelector,
				)}); if (!el) return false; el.scrollIntoView({ block: "start", inline: "nearest" }); return true; })()`,
			);
			await sleep(SETTLE_MS);
		}

		// 4b-ter. Dismiss transient Obsidian notices (toasts) before the
		// cleanliness assert + capture. A stray notice is never part of a docs shot
		// (the cleanliness guard forbids `.notice`); loading a session or changing
		// config can fire one. Remove any present — EXCEPT the intentional MCP OAuth
		// sign-in notice (.agent-client-mcp-auth-notice), which the forceMcpAuthNotice
		// shot below renders on purpose and the cleanliness guard also carves out.
		await deps.cdp.evaluate(
			`(() => { document.querySelectorAll(".notice").forEach((n) => { if (!n.querySelector(".agent-client-mcp-auth-notice")) n.remove(); }); return true; })()`,
		);

		// 4b-quater. Force the MCP OAuth sign-in notice with sample data — the same
		// manager path a real remote OAuth MCP server takes (mcpAuthManager.handleEvent
		// -> reduceMcpAuth -> refreshNotice). Runs AFTER the 4b-ter sweep so the forced
		// notice survives; a primary server + one queued server so the queue line shows.
		if (entry.initialState?.forceMcpAuthNotice) {
			await deps.cdp.evaluate(
				`(() => {
					const p = app.plugins.plugins["agent-console"];
					const mgr = p && p.mcpAuthManager;
					if (!mgr || typeof mgr.handleEvent !== "function") return "no-manager";
					const vid = "screenshot-mcp-auth";
					mgr.handleEvent(vid, { kind: "oauth_request", sessionId: "s1", serverName: "Google Drive", oauthUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=example.apps.googleusercontent.com&redirect_uri=http://localhost&response_type=code&scope=drive.readonly&state=xyz" });
					mgr.handleEvent(vid, { kind: "oauth_request", sessionId: "s2", serverName: "GitHub", oauthUrl: "https://github.com/login/oauth/authorize?client_id=example&scope=repo&state=abc" });
					return "ok";
				})()`,
			);
			await sleep(SETTLE_MS);
		}

		// 4c. Tier-2 mustShow assertion (rubric P2). Window-mode only: screen-mode
		// popovers render in a native popup window outside the renderer DOM, so
		// their bounds aren't queryable here. Assert the single delightful element
		// this shot exists to showcase is (a) present in the DOM and (b) inside the
		// crop region — so a regenerated shot can't silently drop what it sells.
		if (entry.mustShow && !screenMode) {
			let mustShowBounds: Rect;
			try {
				mustShowBounds = await deps.cdp.getElementBounds(
					entry.mustShow,
				);
			} catch {
				throw new Error(
					`mustShow assert: "${entry.name}" — required element not found in DOM: ${entry.mustShow}`,
				);
			}
			const cropCss = await resolveCropRectCss(entry, deps.cdp);
			if (!rectIntersects(cropCss, mustShowBounds)) {
				throw new Error(
					`mustShow assert: "${entry.name}" — element ${entry.mustShow} at ` +
						`(${mustShowBounds.x},${mustShowBounds.y},${mustShowBounds.width},${mustShowBounds.height}) ` +
						`is outside the crop region ` +
						`(${cropCss.x},${cropCss.y},${cropCss.width},${cropCss.height})`,
				);
			}
		}
		// 4d. Tier-2 cleanliness assert (rubric P7). The renderer DOM is queryable
		// regardless of capture backend, so this runs for BOTH window and screen
		// mode (unlike the 4c mustShow assert, which needs renderer crop coords).
		// Fail before capturing if a forbidden element is VISIBLE (error overlay,
		// tab/session-history error, stray notice) or a forbidden internal-name
		// string appears in the visible text (guards an internal-agent-name leak
		// regression — the fixtures run Claude Code/Bedrock). Per-entry
		// forbiddenSelectors/forbiddenText merge with the verified global defaults.
		const assertClean = async (): Promise<void> => {
			const cfg = resolveCleanlinessConfig(
				entry.forbiddenSelectors,
				entry.forbiddenText,
			);
			const probe = await deps.cdp.evaluate<CleanlinessProbeResult>(
				buildCleanlinessProbeExpression(cfg),
			);
			const { ok, violations } = evaluateCleanliness(probe);
			if (!ok) {
				throw new Error(
					`cleanliness assert: "${entry.name}" — ${violations.join("; ")}`,
				);
			}
		};
		await assertClean();
		// The tab the shot shows carries the fixed title.
		if (tabLabel !== undefined) {
			const shown = await deps.cdp.evaluate<unknown>(
				`(() => { /*__acTabLabel*/ const tm = ${CHAT_VIEW}?.tabManagerRef; const t = tm && tm.tabs.find((x) => x.tabId === tm.activeTabId); return t ? t.label : null; })()`,
			);
			if (shown !== tabLabel) {
				throw new Error(`tabLabel: "${entry.name}" — the shot's tab is labeled ${JSON.stringify(shown)}, not ${JSON.stringify(tabLabel)}`);
			}
		}

		// 5. Capture to a temp file. captureMode "screen" uses macOS screencapture
		// of the window's screen region — the only way to capture native popup
		// menus, which render outside the renderer dev:screenshot sees. All other
		// shots use dev:screenshot. effectiveDpr is the display backing scale for
		// screen captures (their crops are authored in window CSS-px and scaled by
		// it); window captures keep the detected renderer DPR.
		const tmpPath = path.join(deps.tmpDir, `${entry.name}-raw.png`);
		let effectiveDpr = deps.devicePixelRatio;
		if (pageMenu && promptFiles.length > 0) {
			// I09, as on the legacy screen path below: the popover needs the
			// turn idle (send glyph, not the STOP square), not a response.
			await deps.cdp.waitForElement(
				`${ACTIVE_PANEL} .agent-client-loading-indicator.agent-client-hidden`,
				RESPONSE_TIMEOUT_MS,
			);
			// The end of the turn can render a notice or an error overlay.
			await assertClean();
		}
		if (screenMode) {
			// I09: ensure the agent turn is idle so the composer send button shows
			// its send glyph, not the in-flight red STOP square. The connect prompt
			// for a popover shot puts a turn in-flight; the send/stop button and the
			// loading indicator are both driven by isSending. The indicator hides up
			// to 1.14 s AFTER isSending goes false (the working face's exit,
			// [[Agent Console Working Face]]), so hidden implies the button is
			// already back to idle; the wait just runs a little longer.
			// Single-phase (NOT the window-mode two-phase) on purpose: a popover
			// does not need an assistant response — the dropdown populates at the
			// ACP handshake — and the connect turn may end WITHOUT ever streaming a
			// response, so requiring the assistant element would hang the capture.
			// Placed immediately before the capture to minimize the window in which
			// a late stream could re-arm the STOP square. Resolves instantly when
			// already idle (e.g. a connect turn that ended without streaming).
			// Skip for settings/no-prompt shots: with no chat panel there is no
			// loading indicator, so the wait would hang to timeout. Only prompt-
			// driven popover shots put a turn in-flight that needs to go idle.
			if (promptFiles.length > 0) {
				await deps.cdp.waitForElement(
					`${ACTIVE_PANEL} .agent-client-loading-indicator.agent-client-hidden`,
					RESPONSE_TIMEOUT_MS,
				);
			}
			const bounds = await deps.cdp.getWindowBounds();
			await deps.cdp.screenCaptureRegion(tmpPath, {
				x: bounds.x,
				y: bounds.y,
				width: bounds.width,
				height: bounds.height,
			});
			// Screen-mode crops are authored directly in raw screencapture pixels
			// (the window is pinned deterministically, so the menu always lands in
			// the same place). effectiveDpr = 1 means the static crop is applied
			// as-is, then resized to the target dims (the 2x→1x downscale gives
			// retina-sharp output). Authoring in raw px sidesteps the renderer
			// viewport-emulation vs real-window coordinate mismatch.
			effectiveDpr = 1;
		} else {
			// Every isolated page capture checks the viewport, so a shot can't
			// silently capture at another entry's size (review round 1).
			if (isolated) {
				await assertPageViewport(entry, deps, pageHero ? SCREEN_WINDOW_HERO : CAPTURE_VIEWPORT);
			}
			await deps.cdp.screenshot(tmpPath);
		}

		// 6. Determine crop region & encode — precedence: group union >
		// single selector > static crop.
		const outputPath = deriveOutputPath(entry, deps.repoRoot);

		if (entry.captureMode === "screen-window") {
			// Full-window screen capture IS the content (real macOS chrome
			// included) — no crop. Downscale to the target width if the raw
			// capture is larger than entry.width; the frame step adds the
			// gradient + soft shadow + rounded corners around the real chrome
			// (frame:{chrome:"none"}). Height follows aspect.
			const meta = await deps.sharp(tmpPath).metadata();
			let pipeline = deps.sharp(tmpPath);
			let outWidth = meta.width ?? entry.width;
			if (entry.width && (meta.width ?? 0) > entry.width) {
				pipeline = pipeline.resize(entry.width);
				outWidth = entry.width;
			}
			await pipeline.webp({ quality: 90 }).toFile(outputPath);
			if (pageHero) lightsScale = outWidth / SCREEN_WINDOW_HERO.width;
		} else if (entry.cropSelectors?.length) {
			// Group crop: union the selectors' bounds (+ cropPadding) into a
			// content region, then center that content on a width×height canvas
			// padded with the header background color (sampled from the content's
			// top-left pixel). Reproduces the upstream "icons centered with
			// padding" look when the icons sit flush at the window edge. A missing
			// selector is a hard error — a group crop with a dropped member would
			// be silently wrong.
			const rects: Rect[] = [];
			for (const sel of entry.cropSelectors) {
				rects.push(await deps.cdp.getElementBounds(sel));
			}
			const padding = entry.cropPadding ?? 16;
			const content = computeCropRect(unionRects(rects), { padding });
			const scaled = scaleRectByDevicePixelRatio(content, effectiveDpr);
			// Clamp the content region to the captured image bounds — the icon
			// cluster often sits flush at the window's right edge, so the padded
			// union can overrun the capture (sharp "bad extract area"). The lost
			// padding is re-synthesized as canvas fill below, so clamping is
			// visually lossless.
			const meta = await deps.sharp(tmpPath).metadata();
			const imgW = meta.width ?? scaled.x + scaled.width;
			const imgH = meta.height ?? scaled.y + scaled.height;
			const cw = Math.min(scaled.width, imgW - scaled.x);
			const ch = Math.min(scaled.height, imgH - scaled.y);
			if (cw > entry.width || ch > entry.height) {
				throw new Error(
					`group-crop content (${cw}×${ch}) exceeds target (${entry.width}×${entry.height}) for "${entry.name}" — increase width/height or reduce cropPadding`,
				);
			}
			const contentBuf = (await deps
				.sharp(tmpPath)
				.extract({
					left: scaled.x,
					top: scaled.y,
					width: cw,
					height: ch,
				})
				.toBuffer()) as Buffer;
			const sample = (await deps
				.sharp(contentBuf)
				.extract({ left: 0, top: 0, width: 1, height: 1 })
				.raw()
				.toBuffer({ resolveWithObject: true })) as { data: Buffer };
			const bg = {
				r: sample.data[0],
				g: sample.data[1],
				b: sample.data[2],
				alpha: 1,
			};
			const ext = computeCenterExtend(cw, ch, entry.width, entry.height);
			await deps
				.sharp(contentBuf)
				.extend({ ...ext, background: bg })
				.webp({ quality: 90 })
				.toFile(outputPath);
		} else {
			// Single selector (auto-bounds) or static crop.
			let cropRect = entry.crop;
			if (entry.cropSelector) {
				try {
					const bounds = await deps.cdp.getElementBounds(
						entry.cropSelector,
						entry.cropSelectorLast,
					);
					const padding = entry.cropPadding ?? 16;
					cropRect = {
						x: Math.max(0, bounds.x - padding),
						y: Math.max(0, bounds.y - padding),
						width: bounds.width + padding * 2,
						height: bounds.height + padding * 2,
					};
				} catch {
					// Selector didn't match — fall back to static crop
				}
			}
			let scaledCrop = scaleRectByDevicePixelRatio(
				cropRect,
				effectiveDpr,
			);
			// Clamp a single cropSelector crop to the captured image bounds. The
			// group-crop path already clamps (it re-synthesizes the lost padding as
			// canvas fill); a single selector emits at native size, so an element
			// flush at the window edge + cropPadding can push the scaled crop past
			// the image → sharp "bad extract area" (paid for twice; worked around
			// with cropPadding 0). Clamping drops only off-image padding (empty
			// edge), so it is visually lossless.
			if (entry.cropSelector) {
				const meta = await deps.sharp(tmpPath).metadata();
				const imgW = meta.width ?? scaledCrop.x + scaledCrop.width;
				const imgH = meta.height ?? scaledCrop.y + scaledCrop.height;
				scaledCrop = {
					...scaledCrop,
					width: Math.min(scaledCrop.width, imgW - scaledCrop.x),
					height: Math.min(scaledCrop.height, imgH - scaledCrop.y),
				};
			}
			// Tier-2 legibility floor (rubric P5). Only the static-crop path resizes
			// to (entry.width, entry.height); an undersized source there upscales and
			// blurs — illegible when the docs site renders the shot small. Gate on the
			// same condition as the resize decision below: cropSelector entries emit
			// at native captured size (no resize), so the floor doesn't apply to them.
			// Uses the exact scaledCrop the encode extracts; throws before any write.
			if (!entry.cropSelector) {
				const leg = checkLegibility({
					sourceWidth: scaledCrop.width,
					sourceHeight: scaledCrop.height,
					targetWidth: entry.width,
					targetHeight: entry.height,
					minScale: entry.minLegibilityScale,
				});
				if (!leg.ok) {
					throw new Error(
						`legibility floor: "${entry.name}" — source ${scaledCrop.width}×${scaledCrop.height} ` +
							`resized to ${entry.width}×${entry.height} is a ${leg.scale.toFixed(2)}× ` +
							`${leg.limitingAxis}-limited ${leg.scale < 1 ? "upscale" : "downscale"}, below ` +
							`the ${leg.minScale}× floor — would blur at display size`,
					);
				}
			}
			const pipeline = deps.sharp(tmpPath).extract({
				left: scaledCrop.x,
				top: scaledCrop.y,
				width: scaledCrop.width,
				height: scaledCrop.height,
			});
			// Static crops resize to the manifest dims; selector crops keep their
			// native captured size (resizing dynamic element bounds distorts).
			const encoded = entry.cropSelector
				? pipeline
				: pipeline.resize(entry.width, entry.height);
			await encoded.webp({ quality: 90 }).toFile(outputPath);
		}

		// 8. Post-processing on the written file. A framed entry (Decision 11) gets
		// the presentation frame (gradient + soft shadow + rounded corners + optional
		// synthetic chrome) INSTEAD of the flat drop shadow — the frame brings its
		// own shadow. Unframed entries keep the flat drop shadow as before.
		const frameCfg = resolveFrameConfig(entry);
		if (frameCfg) {
			await deps.frameImage?.(
				outputPath,
				lightsScale === undefined ? frameCfg : { ...frameCfg, trafficLights: { scale: lightsScale } },
			);
		} else {
			await deps.postProcess?.(outputPath);
		}

		// 9. Restore mobile emulation (before the guard, so a guard failure can't
		// leave the running Obsidian stuck in mobile mode).
		if (entry.mobile) {
			await deps.cdp.setMobileEmulation(false);
		}

		// 10. Content guard (I11 follow-up). The pipeline otherwise reports success
		// on exit code + output dimensions alone, so a blank/degraded capture (e.g.
		// the retina-DPR half-resolution shots that collapsed to ~400 distinct
		// colors with the tooltip lost) still exited ✓ and was only caught by
		// eyeballing the image. Decode the FINAL post-shadow webp, count distinct
		// RGB colors (the calibration surface — alpha ignored so the transparent
		// shadow margin doesn't inflate it), and reject below the per-entry floor
		// (manifest `minDistinctColors`, else the global blank-catcher default). On
		// failure, delete the degraded file (sub-decision b — so it can't be
		// staged) and throw: captureAll records the ✗ and run.ts exits non-zero.
		const floor = entry.minDistinctColors ?? DEFAULT_MIN_DISTINCT_COLORS;
		const { data, channels } = await deps.loadRaw(outputPath);
		const distinct = countDistinctColors(data, channels);
		if (distinct < floor) {
			deps.unlink(outputPath);
			throw new Error(
				`content guard: "${entry.name}" has ${distinct} distinct colors, below the floor of ${floor} — capture is blank/degraded; deleted ${outputPath}`,
			);
		}
	} catch (e) {
		captureError = e;
		throw e;
	} finally {
		// I13: always un-float the fixtures window so it never lingers over the
		// user's daily vault — even if an assert or the content guard threw.
		if (screenMode) {
			await deps.cdp.setWindowAlwaysOnTop(false);
		}
		// Later entries assume the capture viewport.
		if (heroViewport) {
			await deps.cdp
				.setViewport(CAPTURE_VIEWPORT.width, CAPTURE_VIEWPORT.height, deps.devicePixelRatio)
				.catch((e: unknown) => {
					viewportError = e;
				});
		}
		// Tear down a modal this entry opened (forceCloseConfirm,
		// forceBulkCloseConfirm) so it never
		// lingers in studio to overlap a later shot or the user's view.
		if (
			entry.initialState?.forceCloseConfirm ||
			entry.initialState?.forceBulkCloseConfirm
		) {
			await deps.cdp
				.evaluate(
					`(() => { document.querySelectorAll(".modal-container").forEach((m) => { const b = m.querySelector(".modal-close-button"); if (b) { b.click(); } else { m.remove(); } }); return true; })()`,
				)
				.catch(() => {});
		}
		if (viewportError !== undefined) {
			const restore = `couldn't put the ${CAPTURE_VIEWPORT.width}×${CAPTURE_VIEWPORT.height} viewport back after "${entry.name}": ${errorText(viewportError)}`;
			// eslint-disable-next-line no-unsafe-finally -- later entries would render at the hero size
			throw new Error(captureError === undefined ? restore : `${errorText(captureError)}; also ${restore}`);
		}
	}
}

/**
 * The entries a run captures: all of them, or those named by `filter` (one
 * name or a comma-separated list), in manifest order. Throws on unknown names.
 */
export function selectEntries(entries: ManifestEntry[], filter?: string): ManifestEntry[] {
	if (!filter) return entries;
	const names = filter.split(",").map((n) => n.trim()).filter(Boolean);
	const targets = entries.filter((e) => names.includes(e.name));
	const missing = names.filter((n) => !entries.some((e) => e.name === n));
	if (targets.length === 0 || missing.length) {
		throw new Error(`No manifest entry matches filter "${missing.length ? missing.join(", ") : filter}"`);
	}
	return targets;
}

/**
 * Capture all (or filtered) manifest entries. Continues on error.
 */
export async function captureAll(
	entries: ManifestEntry[],
	deps: OrchestratorDeps,
	options: CaptureAllOptions = {},
): Promise<CaptureResult[]> {
	const targets = selectEntries(entries, options.filter);

	const results: CaptureResult[] = [];
	const total = targets.filter((e) => !options.skip?.(e)).length;
	let index = 0;
	let stopped: string | undefined;
	for (const entry of targets) {
		const skipReason = options.skip?.(entry);
		if (stopped && !skipReason) {
			results.push({ name: entry.name, success: false, error: stopped });
			continue;
		}
		if (skipReason) {
			results.push({ name: entry.name, success: true, skipped: skipReason });
			continue;
		}
		options.onEntry?.(entry, ++index, total);
		try {
			// Mark capture-in-progress so the Fixture theme's capture-only hides
			// (the transient scroll-to-bottom pill and non-deterministic info
			// banners) apply for THIS shot. The same fixtures vault doubles as
			// the interactive smoke-test bed (smoke-test-spawn.sh copies it), so
			// the hides must be gated to capture time — otherwise a rule that
			// exists purely for clean screenshots makes those elements
			// impossible to verify by eye during smoke testing.
			await deps.cdp.evaluate(
				`document.body.classList.add("acp-capturing")`,
			);
			await captureEntry(entry, deps);
			results.push({ name: entry.name, success: true });
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			results.push({ name: entry.name, success: false, error: msg });
			if (err instanceof AgentRestoreError) {
				stopped = `not captured: "${err.entryName}" couldn't restore the agent settings, so later entries would run with its agent config`;
			}
		} finally {
			// Always clear the marker — even when the capture threw — so a
			// failed shot can't leave the fixtures vault with chrome hidden for
			// a later smoke test. Swallow cleanup errors so they can't mask the
			// real capture failure recorded above.
			await deps.cdp
				.evaluate(`document.body.classList.remove("acp-capturing")`)
				.catch(() => {});
		}
	}
	return results;
}

/**
 * Resolve an entry's crop region in CSS-pixel space (pre-DPR-scaling) — the
 * same space getElementBounds reports in. Mirrors the capture-path crop
 * precedence (group union > single selector > static) so the mustShow assert
 * checks against exactly the region that will be cropped. Window-mode only.
 */
async function resolveCropRectCss(
	entry: ManifestEntry,
	cdp: CdpLike,
): Promise<Rect> {
	if (entry.cropSelectors?.length) {
		const rects: Rect[] = [];
		for (const sel of entry.cropSelectors) {
			rects.push(await cdp.getElementBounds(sel));
		}
		return computeCropRect(unionRects(rects), {
			padding: entry.cropPadding ?? 16,
		});
	}
	if (entry.cropSelector) {
		try {
			const b = await cdp.getElementBounds(entry.cropSelector);
			const padding = entry.cropPadding ?? 16;
			return {
				x: Math.max(0, b.x - padding),
				y: Math.max(0, b.y - padding),
				width: b.width + padding * 2,
				height: b.height + padding * 2,
			};
		} catch {
			return entry.crop;
		}
	}
	return entry.crop;
}

function sleep(ms: number): Promise<void> {
	return delay(ms);
}

/** Longest the capture waits in the page for a hover tooltip's fade-in. */
const TOOLTIP_SETTLE_MAX_MS = 1500;

/** Poll budget for the main page to become active again after a settings close. */
const MAIN_WINDOW_POLLS = 20;

/**
 * Make the workspace page Obsidian's active document. Closes a settings
 * window if one is active (matched by its document, so any UI language), then waits for `activeDocument` to return to the
 * main page; throws, naming the window, if it doesn't.
 */
async function ensureMainWindowActive(deps: OrchestratorDeps): Promise<void> {
	const other = await deps.cdp.evaluate<string | undefined>(
		`(() => { if (typeof activeDocument === "undefined" || activeDocument === document) return "main"; const t = activeDocument.title; const sd = app.setting && app.setting.activeTab && app.setting.activeTab.containerEl ? app.setting.activeTab.containerEl.ownerDocument : null; if (sd === activeDocument || t.startsWith("Settings - ")) app.setting.close(); return t; })()`,
	);
	if (typeof other !== "string" || other === "main") return;
	for (let i = 0; i < MAIN_WINDOW_POLLS; i++) {
		await sleep(100);
		const onMain = await deps.cdp.evaluate<boolean>(`activeDocument === document`).catch(() => false);
		if (onMain) return;
	}
	throw new Error(`another window is active (${JSON.stringify(other)}); modals and notices would open there instead of the captured page`);
}

/** Poll interval (ms) for the animation per-frame content wait. */
const ANIM_CONTENT_POLL_MS = 100;

/**
 * Wait until the ACTIVE (visible) tab panel's rendered text contains `text`,
 * or throw on timeout. This is the content-level signal the animation path
 * needs after an `activateTab`: the tab-active class flips synchronously while
 * the transcript re-renders a tick later, so a fixed settle can screenshot the
 * PREVIOUS tab (the "one hold late" bug that dropped the last tab from the
 * hero GIF). Polling the visible panel's textContent keys capture to the real
 * content switch, not a proxy (sdlc.md § Assert the Outcome).
 */
async function waitForActivePanelText(
	deps: OrchestratorDeps,
	text: string,
	timeoutMs: number,
): Promise<void> {
	const expr = `(() => { const p = document.querySelector(${JSON.stringify(
		ACTIVE_PANEL,
	)}); return !!p && (p.textContent || "").includes(${JSON.stringify(
		text,
	)}); })()`;
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const ok = await deps.cdp.evaluate<boolean>(expr);
		if (ok) return;
		if (Date.now() >= deadline) {
			throw new Error(
				`waitForActivePanelText: timeout waiting for "${text}" in the active panel after ${timeoutMs}ms`,
			);
		}
		await sleep(ANIM_CONTENT_POLL_MS);
	}
}

/**
 * Animation capture path (v2): drive each frame, capture window-mode, crop each
 * to the SAME static crop (no jitter), then encode to `<name>.gif`. Window-mode
 * only — both target GIFs are in-renderer DOM (context strip / editor / chat),
 * so no screen-mode/native-popup handling is needed. The drop shadow is NOT
 * applied (the upstream GIFs are flat).
 */
/**
 * Apply per-entry layout overrides once before capture: collapse the left
 * sidebar (file explorer) and/or force the Agent Console right-sidebar width
 * so the multi-session tab bar is the focal point (hero composition). Both are
 * fixtures-window-only tweaks; the right-split width persists across the
 * animation's tab opens. Placed after the panel opens + settles.
 */
async function applyLayoutOverrides(
	entry: ManifestEntry,
	deps: OrchestratorDeps,
): Promise<void> {
	if (entry.collapseLeftSidebar) {
		await deps.cdp.evaluate(
			`(() => { app.workspace.leftSplit.collapse(); return true; })()`,
		);
	}
	if (entry.rightSplitWidth) {
		const w = `${entry.rightSplitWidth}px`;
		await deps.cdp.evaluate(
			`(() => { const rs = document.querySelector(".workspace-split.mod-right-split"); if (rs) rs.style.width = ${JSON.stringify(w)}; return !!rs; })()`,
		);
	}
}

async function captureAnimationEntry(
	entry: ManifestEntry,
	deps: OrchestratorDeps,
): Promise<void> {
	const spec = entry.animation;
	if (!spec) return;

	// Initial state — the subset the GIF entries need (mirrors captureEntry's
	// step 1b/2 without the still-only popover/prompt machinery).
	if (entry.agentId) {
		await deps.cdp.evaluate(
			`(() => { const s = app.plugins.plugins["agent-console"].settings; s.defaultAgentId = ${JSON.stringify(entry.agentId)}; return s.defaultAgentId; })()`,
		);
	}
	if (entry.initialState?.openNote) {
		await deps.cdp.evaluate(
			`app.workspace.openLinkText("${entry.initialState.openNote}", "", false)`,
		);
	}
	if (entry.initialState?.openNotes?.length) {
		await deps.cdp.evaluate(
			`(() => { app.workspace.getLeavesOfType("markdown").forEach((l) => l.detach()); app.workspace.getLeavesOfType("bases").forEach((l) => l.detach()); return true; })()`,
		);
		const notes = entry.initialState.openNotes;
		for (let n = 0; n < notes.length; n++) {
			const where = n === 0 ? "false" : '"tab"';
			await deps.cdp.evaluate(
				`app.workspace.openLinkText(${JSON.stringify(notes[n])}, "", ${where})`,
			);
			await sleep(SETTLE_MS);
		}
	}
	if (entry.initialState?.clickRibbon) {
		await deps.cdp.evaluate(
			`app.workspace.detachLeavesOfType(${VIEW_JSON})`,
		);
		await deps.cdp.executeCommand("agent-console:open-chat-view");
	}
	if (entry.initialState?.openChatView) {
		await deps.cdp.executeCommand("agent-console:open-chat-view");
	}
	await sleep(SETTLE_MS);
	await applyLayoutOverrides(entry, deps);

	// Build the multi-session tab bar (Japan trip / Launch check / Newsletter)
	// so the GIF can cycle the active tab — same helper the still hero uses.
	await restoreSessionsIntoTabs(entry, deps);

	// The frames render at the capture viewport (isolated driver).
	if (deps.cdp.isolated === true) await assertPageViewport(entry, deps, CAPTURE_VIEWPORT);

	// Crop resolved ONCE (from cropSelector/cropSelectors when present, else the
	// static crop; CSS px → device px), reused for every frame so the GIF
	// doesn't jitter; clamped to the captured image bounds per frame.
	const cropCss = await resolveCropRectCss(entry, deps.cdp);
	const scaledCrop = scaleRectByDevicePixelRatio(
		cropCss,
		deps.devicePixelRatio,
	);
	const floor = entry.minDistinctColors ?? DEFAULT_MIN_DISTINCT_COLORS;
	const frames: AnimationFrameInput[] = [];
	// Option (c) chrome: a synthetic macOS title bar per frame (no gradient
	// matte — keeps the GIF palette tight). Only when the entry opts into
	// `frame` with chrome "macos" AND the chromeFrame dep is bound.
	const frameCfg = resolveFrameConfig(entry);
	const frameChrome =
		frameCfg?.chrome === "macos" && deps.chromeFrame ? frameCfg : null;

	for (let fi = 0; fi < spec.frames.length; fi++) {
		const frame = spec.frames[fi];
		for (const action of frame.actions ?? []) {
			await applyAnimationAction(action, deps);
		}
		// Content-level wait: an action that switches the active tab flips the
		// tab-active class synchronously while the transcript re-renders a tick
		// later. Wait on the newly-visible panel's actual content (a selector
		// and/or a text substring unique to the target tab) so the capture
		// can't land one hold behind — the fixed settle below is only a final
		// paint buffer, not the switch signal.
		if (frame.awaitSelector) {
			await deps.cdp.waitForElement(
				`${ACTIVE_PANEL} ${frame.awaitSelector}`,
				RESPONSE_TIMEOUT_MS,
			);
		}
		if (frame.awaitText) {
			await waitForActivePanelText(
				deps,
				frame.awaitText,
				RESPONSE_TIMEOUT_MS,
			);
		}
		// Foreground the window before capturing. A background Obsidian window's
		// compositor throttles/defers repaints, so the OS-level window
		// screenshot can lag one tab-switch behind the DOM (the "one hold late"
		// bug — the DOM/content-wait above passes instantly since panels are
		// pre-rendered, but the pixels still show the prior tab). Focusing forces
		// the foreground repaint; the settle below lets it complete. Mirrors the
		// still path (captureEntry), which focuses before its single shot.
		await deps.cdp.focusWindow();
		await sleep(SETTLE_MS);

		// Dismiss transient Obsidian notices, then assert cleanliness — the
		// still path does both. Activating a restored tab can (re)connect its
		// session and fire a "new chat started in …" toast; without this it
		// bakes into the GIF (caught 2026-07-01 on the hero-GIF rework). The
		// per-frame cleanliness assert FAILS the run rather than silently
		// shipping a bad frame (sdlc.md § Assert the Outcome).
		await deps.cdp.evaluate(
			`(() => { document.querySelectorAll(".notice").forEach((n) => n.remove()); return true; })()`,
		);
		{
			const cfg = resolveCleanlinessConfig(
				entry.forbiddenSelectors,
				entry.forbiddenText,
			);
			const probe = await deps.cdp.evaluate<CleanlinessProbeResult>(
				buildCleanlinessProbeExpression(cfg),
			);
			const { ok, violations } = evaluateCleanliness(probe);
			if (!ok) {
				throw new Error(
					`cleanliness assert: "${entry.name}" frame ${fi} — ${violations.join("; ")}`,
				);
			}
		}

		const tmpPath = path.join(deps.tmpDir, `${entry.name}-frame-${fi}.png`);
		// Warm-up shot (discarded): `dev:screenshot` captures the compositor
		// state as of roughly the PREVIOUS invocation, so in a rapid cycle the
		// first shot after a tab switch returns the prior tab (frame N showed
		// state N-1 — awaitText + focus + settle did NOT fix it because the lag
		// is in the capture buffer, not the DOM/paint). A throwaway shot flushes
		// that buffer so the real shot below reflects the current tab.
		await deps.cdp.screenshot(tmpPath);
		await sleep(SETTLE_MS);
		await deps.cdp.screenshot(tmpPath);

		const meta = await deps.sharp(tmpPath).metadata();
		const imgW = meta.width ?? scaledCrop.x + scaledCrop.width;
		const imgH = meta.height ?? scaledCrop.y + scaledCrop.height;
		const cw = Math.min(scaledCrop.width, imgW - scaledCrop.x);
		const ch = Math.min(scaledCrop.height, imgH - scaledCrop.y);
		const framePng = (await deps
			.sharp(tmpPath)
			.extract({
				left: scaledCrop.x,
				top: scaledCrop.y,
				width: cw,
				height: ch,
			})
			.resize(entry.width, entry.height)
			.png()
			.toBuffer()) as Buffer;

		// Per-frame content guard (I12 pattern) — a blank/degraded frame (a
		// mis-driven step, an empty panel) collapses to a handful of colors.
		// Decode the cropped frame to raw RGB and fail the run below the floor,
		// before any GIF is written.
		const { data, info } = (await deps
			.sharp(framePng)
			.raw()
			.toBuffer({ resolveWithObject: true })) as {
			data: Buffer;
			info: { channels: number };
		};
		const distinct = countDistinctColors(data, info.channels);
		if (distinct < floor) {
			throw new Error(
				`content guard: "${entry.name}" frame ${fi} has ${distinct} distinct colors, below the floor of ${floor} — blank/degraded frame`,
			);
		}

		// Content guard ran on the cropped CONTENT (pre-chrome) so the
		// calibrated distinct-color floor stays comparable; apply chrome after.
		let outFrame = framePng;
		if (frameChrome && deps.chromeFrame) {
			outFrame = await deps.chromeFrame(framePng, {
				chromeHeight: frameChrome.chromeHeight,
			});
		}
		frames.push({ buffer: outFrame, holdMs: frame.holdMs });
	}

	const outputPath = deriveOutputPath(entry, deps.repoRoot, "gif");
	await deps.encodeGif({
		frames,
		fps: spec.fps,
		outPath: outputPath,
		maxBytes: spec.maxBytes,
	});
}

/**
 * Apply one animation drive action via a focus-independent primitive (NEVER
 * CDP Input — dropped off-frontmost, the I13/I15 wall).
 */
async function applyAnimationAction(
	action: AnimationAction,
	deps: OrchestratorDeps,
): Promise<void> {
	switch (action.type) {
		case "click":
			await deps.cdp.clickElement(action.selector);
			if (action.waitFor) {
				await deps.cdp.waitForElement(
					action.waitFor,
					RESPONSE_TIMEOUT_MS,
				);
			}
			break;
		case "wait":
			await deps.cdp.waitForElement(action.selector, RESPONSE_TIMEOUT_MS);
			break;
		case "activateTab": {
			const ids = JSON.parse(
				(await deps.cdp.evaluate<string>(
					`JSON.stringify(${CHAT_VIEW}.tabManagerRef.tabs.map((t) => t.tabId))`,
				)) ?? "[]",
			) as string[];
			if (ids.length > 0) {
				const idx = Math.max(0, Math.min(action.index, ids.length - 1));
				await deps.cdp.evaluate(
					`${CHAT_VIEW}.tabManagerRef.setActiveTab(${JSON.stringify(ids[idx])})`,
				);
			}
			break;
		}
		case "draft": {
			const draft = action.text
				.replace(/\\/g, "\\\\")
				.replace(/`/g, "\\`")
				.replace(/\$/g, "\\$");
			await deps.cdp.evaluate(
				`(() => {
					const ta = Array.from(document.querySelectorAll('textarea.agent-client-chat-input-textarea')).find((t) => t.offsetParent !== null);
					if (!ta) return false;
					ta.focus();
					const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
					setter.call(ta, "");
					ta.dispatchEvent(new Event('input', { bubbles: true }));
					document.execCommand('insertText', false, \`${draft}\`);
					return true;
				})()`,
			);
			break;
		}
	}
}

/**
 * Poll `activeDocument.querySelector(selector)` (the focused settings window on
 * Obsidian 1.13) until truthy or timeout. The stock waitForElement targets the
 * main-window `document`, which is empty while settings are popped out. See I187.
 */
async function waitForActiveDocumentSelector(
	deps: OrchestratorDeps,
	selector: string,
	timeoutMs = 10000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	const expr = `!!activeDocument.querySelector(${JSON.stringify(selector)})`;
	while (true) {
		const ok = await deps.cdp.evaluateInSettings<boolean>(expr);
		if (ok) return;
		if (Date.now() >= deadline) {
			throw new Error(
				`settings-window: timeout waiting for activeDocument selector ${selector} after ${timeoutMs}ms`,
			);
		}
		await sleep(200);
	}
}

/** Settings window content size when an entry doesn't set `settingsWindowSize`. */
export const DEFAULT_SETTINGS_WINDOW_SIZE = { width: 1200, height: 900 };

/**
 * Put the template's agent `command`/`env` (every agent the template names)
 * and custom agents in place while settings are open, so the seeded absolute
 * paths and run marker never render. Written straight to the settings object
 * without a save, but a settings action during the entry ("Add custom agent")
 * can save it; captureEntry's agent snapshot puts the seeded values back
 * through the settings writer either way, and fails the entry if it can't.
 */
function templateSwapExpression(template: Record<string, unknown>): string {
	return `(() => { const s = app.plugins.plugins["agent-console"].settings; const t = ${JSON.stringify(template)}; for (const k of Object.keys(t)) { if (k === "customAgents") continue; const a = t[k]; if (a && s[k]) s[k] = { ...s[k], command: a.command ?? "", env: a.env ?? [] }; } s.customAgents = Array.isArray(t.customAgents) ? t.customAgents : []; return true; })()`;
}

/** Id of the style that turns pointer hover off in the settings page. */
const NO_HOVER_STYLE_ID = "ac-capture-no-hover";

/**
 * Stop the crop padding 1 px short of the nearest unit the content box left
 * out above or below (`limitTop` / `limitBottom`), so a dropped card's edge
 * never shows. `content` is the unpadded content: a limit inside it (from
 * another crop selector's box) is ignored, and the clamp never cuts into it.
 * Unchanged when no box has a usable limit.
 */
export function clampPadding(
	r: Rect,
	boxes: readonly { limitTop?: number; limitBottom?: number }[],
	content: Rect,
): Rect {
	const cTop = content.y;
	const cBottom = content.y + content.height;
	// The content box reports limits with 0.5 px rounding slack.
	const tops = boxes.map((b) => b?.limitTop).filter((v): v is number => typeof v === "number" && v <= cTop + 0.5);
	const bottoms = boxes.map((b) => b?.limitBottom).filter((v): v is number => typeof v === "number" && v >= cBottom - 0.5);
	const top = tops.length ? Math.max(r.y, Math.min(cTop, Math.max(...tops) + 1)) : r.y;
	const bottom = bottoms.length ? Math.min(r.y + r.height, Math.max(cBottom, Math.min(...bottoms) - 1)) : r.y + r.height;
	return bottom > top ? { ...r, y: top, height: bottom - top } : r;
}

/** `r` clipped to `bound` (unchanged when there is no bound or no overlap). */
export function clampRectTo(r: Rect, bound: Rect | null): Rect {
	if (!bound) return r;
	const x = Math.max(r.x, bound.x);
	const y = Math.max(r.y, bound.y);
	const right = Math.min(r.x + r.width, bound.x + bound.width);
	const bottom = Math.min(r.y + r.height, bound.y + bound.height);
	if (right <= x || bottom <= y) return r;
	return { x, y, width: right - x, height: bottom - y };
}

/** Click the settings row with this displayed name (a sub-page or action row). */
function settingRowClickExpression(name: string): string {
	return `(() => { const want = ${JSON.stringify(name)}; const norm = (s) => (s || "").replace(/\\s+/g, " ").trim(); const row = Array.from(activeDocument.querySelectorAll(".vertical-tab-content .setting-item")).find((it) => norm(it.querySelector(".setting-item-name") && it.querySelector(".setting-item-name").textContent) === want); if (!row) return false; row.click(); return true; })()`;
}

/**
 * Capture an entry whose subject is Obsidian 1.13's standalone declarative
 * settings window (I187). Opens settings through the driver (non-focusable
 * on the isolated driver), drives `openSettingPage`, `clickSequence`,
 * `scrollToSettingText` and `scrollIntoViewSelector` where the settings DOM
 * lives (`evaluateInSettings`; `app.*` stays on the main page), asserts
 * `mustShow` and cleanliness there, then captures the settings page and crops
 * it to `cropSelector`/`cropSelectors`. Leaves the settings window closed.
 */
async function captureSettingsWindowEntry(
	entry: ManifestEntry,
	deps: OrchestratorDeps,
): Promise<void> {
	const tabId = entry.initialState?.openSettings;
	if (!tabId) {
		throw new Error(
			`settings-window entry "${entry.name}" requires initialState.openSettings`,
		);
	}
	const cropSels = entry.cropSelectors?.length
		? entry.cropSelectors
		: entry.cropSelector
			? [entry.cropSelector]
			: [];
	if (cropSels.length === 0) {
		throw new Error(
			`settings-window entry "${entry.name}" requires cropSelector`,
		);
	}
	if (entry.initialState?.openNote) {
		await deps.cdp.evaluate(
			`app.workspace.openLinkText("${entry.initialState.openNote}", "", false)`,
		);
	}
	const inSettings = <T>(expr: string): Promise<T> =>
		deps.cdp.evaluateInSettings<T>(expr);
	try {
		if (deps.agentTemplate) {
			await deps.cdp.evaluate(templateSwapExpression(deps.agentTemplate));
		}
		// The capture reads the settings window's own render buffer, so it
		// never needs to be visible or focused.
		const size = entry.settingsWindowSize ?? DEFAULT_SETTINGS_WINDOW_SIZE;
		await deps.cdp.openSettingsHidden(tabId, {
			width: size.width,
			height: size.height,
			dpr: deps.devicePixelRatio,
		});
		await sleep(SETTLE_MS);

		const page = entry.initialState?.openSettingPage;
		if (page) {
			const clicked = await inSettings<boolean>(settingRowClickExpression(page));
			if (clicked !== true) {
				throw new Error(
					`settings-window entry "${entry.name}": no settings row named ${JSON.stringify(page)}`,
				);
			}
			await waitForActiveDocumentSelector(deps, ".setting-page-back-button");
		}

		for (const step of entry.initialState?.clickSequence ?? []) {
			await inSettings<boolean>(
				`(() => { const el = activeDocument.querySelector(${JSON.stringify(step.selector)}); if (el) el.click(); return Boolean(el); })()`,
			);
			if (step.waitFor) {
				await waitForActiveDocumentSelector(deps, step.waitFor);
			}
		}

		// The capture is the settings window's viewport, so a group below the
		// fold must be scrolled into view first: put the named setting's group
		// (or the setting itself) at the top of the pane.
		if (entry.initialState?.scrollToSettingText) {
			const txt = JSON.stringify(entry.initialState.scrollToSettingText);
			await inSettings<boolean>(
				`(() => { const item = [...activeDocument.querySelectorAll(".setting-item")].find((e) => e.querySelector(".setting-item-name")?.textContent?.trim() === ${txt}); if (!item) return false; (item.closest(".setting-group") ?? item).scrollIntoView({ block: "start" }); return true; })()`,
			);
		}
		if (entry.initialState?.scrollIntoViewSelector) {
			await inSettings<boolean>(
				`(() => { const el = activeDocument.querySelector(${JSON.stringify(entry.initialState.scrollIntoViewSelector)}); if (!el) return false; el.scrollIntoView({ block: "start", inline: "nearest" }); return true; })()`,
			);
		}

		if (entry.mustShow) {
			await waitForActiveDocumentSelector(deps, entry.mustShow);
		}
		await sleep(SETTLE_MS);
		// I184: the Obsidian 1.13 sub-page transition paints async after the DOM
		// lands (the waits above pass pre-paint), so a navigated capture needs
		// an extra settle for the fade/slide to finish.
		if (page || entry.initialState?.clickSequence?.length) {
			await sleep(1200);
		}

		// A native <select> popup is drawn by the OS outside the page, so the
		// shot shows a DOM replica of the open list instead (PR 2c). Built
		// last, after the scrolls and settles, so the select doesn't move
		// between the replica and the capture.
		const nativeSelect = entry.initialState?.openNativeSelect;
		if (nativeSelect) {
			await waitForActiveDocumentSelector(deps, nativeSelect);
			const built = await inSettings<unknown>(nativeSelectReplicaExpression(nativeSelect));
			if (built !== "ok") {
				throw new Error(`settings-window entry "${entry.name}": ${String(built)}`);
			}
		}

		// No hover state in the shot: the invisible settings window can sit
		// under the user's pointer. Nothing in the page takes the pointer any
		// more, and the pointer is moved so hover is recomputed. The settings
		// window is destroyed after the entry; the finally below also removes
		// the style from the workspace page, where the legacy driver can put it.
		await inSettings<boolean>(
			`(() => { const s = activeDocument.createElement("style"); s.id = ${JSON.stringify(NO_HOVER_STYLE_ID)}; s.textContent = "* { pointer-events: none !important; transition: none !important; }"; activeDocument.head.appendChild(s); return true; })()`,
		);
		await deps.cdp.settingsPointerAway?.();
		// Longer than Obsidian's 150 ms row background fade.
		await sleep(250);

		const geom = await inSettings<{ dpr: number; rects: ((Rect & { limitTop?: number; limitBottom?: number }) | null)[]; pane: Rect | null; inner: number[] }>(
			`(() => { const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }; return { dpr: activeWindow.devicePixelRatio, rects: ${settingsContentBoxesExpression(cropSels)}, pane: box(activeDocument.querySelector(".vertical-tab-content")), inner: [activeWindow.innerWidth, activeWindow.innerHeight] }; })()`,
		);
		const missing = cropSels.find((_, i) => !geom?.rects?.[i]);
		if (missing !== undefined) {
			throw new Error(
				`settings-window entry "${entry.name}": cropSelector "${missing}" not found in the settings window`,
			);
		}
		if (deps.cdp.isolated === true) {
			if (geom.dpr !== deps.devicePixelRatio) {
				throw new Error(
					`settings-window entry "${entry.name}": settings window devicePixelRatio is ${geom.dpr}, expected ${deps.devicePixelRatio}`,
				);
			}
			const [w, h] = geom.inner ?? [];
			if (w !== size.width || h !== size.height) {
				throw new Error(
					`settings-window entry "${entry.name}": settings window renders at ${w}×${h}, expected ${size.width}×${size.height}`,
				);
			}
		}
		// The padding never reaches past the settings pane, so the window
		// title and the settings nav stay out of the shot.
		const contentUnion = unionRects(geom.rects as Rect[]);
		const contentCss = clampPadding(
			clampRectTo(
				computeCropRect(contentUnion, {
					padding: entry.cropPadding ?? 16,
				}),
				geom.pane,
			),
			geom.rects as { limitTop?: number; limitBottom?: number }[],
			contentUnion,
		);

		// Cleanliness (rubric P7) on what the crop shows, including input
		// values: the settings UI shows each agent's Path and Environment.
		{
			const cfg = resolveCleanlinessConfig(
				[...(entry.forbiddenSelectors ?? []), ".setting-item:hover"],
				[...(entry.forbiddenText ?? []), ...(deps.seededText ?? [])],
			);
			const probe = await inSettings<CleanlinessProbeResult>(
				buildCleanlinessProbeExpression(cfg, { root: "activeDocument", inputValues: true, clip: contentCss }),
			);
			const { ok, violations } = evaluateCleanliness(probe);
			if (!ok) {
				throw new Error(
					`cleanliness assert: "${entry.name}" — ${violations.join("; ")}`,
				);
			}
		}
		// The settings page capture is the full window viewport (frameless:
		// the titlebar is drawn in the page), so element client rects map 1:1
		// into the capture, at the window's device pixel ratio.
		const tmpPath = path.join(deps.tmpDir, `${entry.name}.png`);
		await deps.cdp.captureSettingsWindow(tmpPath);
		const scaled = scaleRectByDevicePixelRatio(contentCss, geom.dpr);
		const meta = await deps.sharp(tmpPath).metadata();
		const imgW = meta.width ?? scaled.x + scaled.width;
		const imgH = meta.height ?? scaled.y + scaled.height;
		const cw = Math.min(scaled.width, imgW - scaled.x);
		const ch = Math.min(scaled.height, imgH - scaled.y);
		const outputPath = deriveOutputPath(entry, deps.repoRoot);
		await deps
			.sharp(tmpPath)
			.extract({ left: scaled.x, top: scaled.y, width: cw, height: ch })
			.webp({ quality: 90 })
			.toFile(outputPath);
		// The shared drop shadow, as on the main path.
		await deps.postProcess?.(outputPath);

		// Content guard (I11 follow-up), as on the main path.
		const floor = entry.minDistinctColors ?? DEFAULT_MIN_DISTINCT_COLORS;
		const { data, channels } = await deps.loadRaw(outputPath);
		const distinct = countDistinctColors(data, channels);
		if (distinct < floor) {
			deps.unlink(outputPath);
			throw new Error(
				`content guard: "${entry.name}" has ${distinct} distinct colors, below the floor of ${floor} — capture is blank/degraded; deleted ${outputPath}`,
			);
		}
	} finally {
		try {
			await deps.cdp.evaluate(`(app.setting.close(), "closed")`);
		} finally {
			// On the legacy driver the no-hover style lands in whatever document
			// is active; take it out of the workspace page too, even when
			// closing settings failed.
			await deps.cdp
				.evaluate(`(() => { document.getElementById(${JSON.stringify(NO_HOVER_STYLE_ID)})?.remove(); return true; })()`)
				.catch(() => {});
		}
	}
}
