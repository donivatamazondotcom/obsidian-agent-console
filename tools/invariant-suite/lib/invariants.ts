/**
 * Invariant probe definitions for the in-Obsidian invariant suite.
 *
 * Each invariant encodes a standing behavior that has regressed at least
 * once (the mapped Ixx class) and is probeable in a RUNNING Obsidian via
 * CDP `Runtime.evaluate` — the layer jsdom unit tests structurally cannot
 * reach (real workspace focus, keymap scope stack, plugin data on disk).
 *
 * Probes must be safe against a disposable smoke vault (studio / ST-*):
 * read-only where possible; any state they create (e.g. a new chat tab)
 * must be inconsequential in a vault with no precious sessions. The
 * runner refuses non-smoke vaults for this reason (see run.ts).
 *
 * Spec: vault note "Verification Overhaul" (Pillar 3).
 */
import { setTimeout as delay } from "node:timers/promises";
import type { Cdp } from "../../screenshots/lib/cdp";

export type InvariantStatus = "pass" | "fail" | "skip" | "todo";

export interface InvariantResult {
	id: string;
	name: string;
	/** The regression class this guards (public PR refs live in the repo history). */
	guards: string;
	status: InvariantStatus;
	detail: string;
}

export interface Invariant {
	id: string;
	name: string;
	guards: string;
	run(cdp: Cdp): Promise<{ status: InvariantStatus; detail: string }>;
}

const PLUGIN_ID = "agent-console";
const VIEW_TYPE = "agent-console-chat-view";

/** Wrap a page-side IIFE so it returns a JSON string we can parse. */
function pageJson(body: string): string {
	return `JSON.stringify((() => { ${body} })())`;
}

async function evalJson<T>(cdp: Cdp, body: string): Promise<T> {
	const raw = await cdp.evaluate<string>(pageJson(body));
	return JSON.parse(raw) as T;
}

/**
 * INV-1 — Composer focus after "New chat".
 * Executes the new-chat command, then asserts document.activeElement is the
 * composer textarea. Guards the focus-return class (composer focus lost
 * after send / stop / new chat).
 */
const composerFocusNewChat: Invariant = {
	id: "INV-1",
	name: "Composer focus after new chat",
	guards: "focus-return class (I166)",
	async run(cdp) {
		await cdp.executeCommand(`${PLUGIN_ID}:open-chat-view`);
		await cdp.waitForElement(".agent-client-chat-input-textarea");
		await cdp.executeCommand(`${PLUGIN_ID}:new-chat`);
		// Focus lands after React commit; poll briefly instead of a blind sleep.
		const deadline = Date.now() + 3000;
		let detail = "";
		while (Date.now() < deadline) {
			const r = await evalJson<{ focused: boolean; active: string }>(
				cdp,
				`const ae = document.activeElement;
				 return {
					focused: !!ae && ae.classList.contains("agent-client-chat-input-textarea"),
					active: ae ? (ae.tagName + "." + (ae.className || "")) : "none",
				 };`,
			);
			if (r.focused) {
				return { status: "pass", detail: "activeElement is the composer textarea" };
			}
			detail = r.active;
			await delay(100);
		}
		return {
			status: "fail",
			detail: `composer not focused after new-chat; activeElement=${detail}`,
		};
	},
};

/**
 * INV-2 — No chat-UI keymap scope while the panel is inactive.
 * Switches the active leaf to a fresh empty leaf (a real focus-leave, the
 * user action behind the regression class), then asserts no scope on the
 * keymap stack is — or descends from — the chat view's scope. Obsidian
 * itself keeps the ACTIVE view's own (keyless) scope pushed; that is normal
 * and excluded. Restores the chat leaf afterwards. Guards the scope-leak
 * class (Cmd+W firing in editor leaves, accumulated scopes).
 */
const keymapScopeBalance: Invariant = {
	id: "INV-2",
	name: "No chat-UI keymap scope when panel inactive",
	guards: "scope-leak class (I156/I161/I155)",
	async run(cdp) {
		// A focus-shifting evaluate frequently drops its CDP response even
		// though the side effect lands (same pattern as Cdp.focusWindow).
		const evalTolerant = async (expr: string) => {
			try {
				await cdp.evaluate(expr);
			} catch {
				/* response dropped; side effect still lands */
			}
		};
		await evalTolerant(
			`(() => {
				const ws = window.app.workspace;
				const tmp = ws.getLeaf("tab");
				window.__invariantSuiteTempLeaf = tmp;
				ws.setActiveLeaf(tmp, { focus: true });
				return true;
			})()`,
		);
		await delay(400);
		try {
			const r = await evalJson<{
				switched: boolean;
				chatScopesOnStack: number;
				prevScopes: number;
			}>(
				cdp,
				`const ws = window.app.workspace;
				 const km = window.app.keymap;
				 const chatLeaf = ws.getLeavesOfType("${VIEW_TYPE}")[0];
				 const chatScope = chatLeaf ? chatLeaf.view.scope : null;
				 const active = ws.activeLeaf ? ws.activeLeaf.view.getViewType() : "none";
				 const stack = [km.scope, ...(km.prevScopes || [])];
				 const descendsFromChat = (s) => {
					let c = s, i = 0;
					while (c && i < 10) {
						if (chatScope && c === chatScope) return true;
						c = c.parent; i++;
					}
					return false;
				 };
				 return {
					switched: active !== "${VIEW_TYPE}",
					chatScopesOnStack: chatScope ? stack.filter(descendsFromChat).length : 0,
					prevScopes: (km.prevScopes || []).length,
				 };`,
			);
			if (!r.switched) {
				return {
					status: "skip",
					detail: "could not move active leaf off the chat view; probe inconclusive",
				};
			}
			if (r.chatScopesOnStack > 0) {
				return {
					status: "fail",
					detail: `${r.chatScopesOnStack} chat-UI scope(s) still on the keymap stack while the panel is inactive (prevScopes=${r.prevScopes})`,
				};
			}
			return {
				status: "pass",
				detail: "no chat-UI scope on the keymap stack with the panel inactive",
			};
		} finally {
			await evalTolerant(
				`(() => {
					const ws = window.app.workspace;
					const tmp = window.__invariantSuiteTempLeaf;
					if (tmp) { tmp.detach(); delete window.__invariantSuiteTempLeaf; }
					const chat = ws.getLeavesOfType("${VIEW_TYPE}")[0];
					if (chat) ws.setActiveLeaf(chat, { focus: true });
					return true;
				})()`,
			);
		}
	},
};

/** A saved record as INV-3 reads it; the page script returns records as stored. */
export interface IndexRecord {
	recordId?: unknown;
	sessionId?: unknown;
	agentId?: unknown;
	helperOf?: unknown;
	helperSynced?: unknown;
	lastTurnAt?: unknown;
	subagentOf?: unknown;
	createdAt?: unknown;
	updatedAt?: unknown;
}

/** A per-leaf tab slice as INV-3 reads it. */
export interface IndexTabSlice {
	sessionId?: unknown;
	recordId?: unknown;
}

export interface SessionIndexReport {
	invalidEntries: number;
	duplicateRecordIds: string[];
	duplicateSessionIds: string[];
	missingFiles: string[];
	/** Tab-less helper records with no transcript file: valid by design (b3 §1 step 1, I428). */
	tablessHelpers: string[];
	orphanSlices: string[];
	sessions: number;
}

/** The store's file-name escaping (`sessionFileStem`, resolvers/session-retention.ts). */
const fileStem = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "_");

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * I428: a record `recordHelperLink` created for a helper no tab ever saved.
 * It has `helperOf` and neither `helperSynced` (raised by a save from a tab
 * that rendered the helper's replay) nor `lastTurnAt` (stamped by a turn-end
 * save). Both are written only after the transcript file lands (I295; the
 * adopt copy is the one exception, so INV-3 assumes no save is in flight).
 * So a helper record with either field and no file has lost its transcript.
 */
export function isTablessHelperRecord(r: IndexRecord): boolean {
	const synced = typeof r.helperSynced === "number" ? r.helperSynced : 0;
	if (str(r.helperOf) !== "" && synced === 0 && r.lastTurnAt === undefined) return true;
	// [[Claude Code sub-agent tabs]] §2: a sub-agent's record written at open
	// (`recordSubagentOpen` sets both times to one value) before any save.
	// A rename before the first save moves `updatedAt`; that record is then
	// listed until a save lands (accepted, no user impact).
	return str(r.subagentOf) !== "" && str(r.createdAt) !== "" && r.createdAt === r.updatedAt;
}

/**
 * INV-3's checks over the saved-session index, the file names in the
 * plugin's `sessions/` folder, and the per-leaf tab slices.
 */
export function checkSessionIndex(input: {
	sessions: readonly IndexRecord[];
	files: readonly string[];
	tabs: readonly IndexTabSlice[];
}): SessionIndexReport {
	const { sessions, tabs } = input;
	const files = new Set(input.files);
	const hasFile = (id: string) => files.has(fileStem(id) + ".json");
	const invalidEntries = sessions.filter(
		(x) => !str(x.recordId) || !str(x.sessionId) || !str(x.agentId),
	).length;
	const missingFiles: string[] = [];
	const tablessHelpers: string[] = [];
	for (const x of sessions) {
		const id = str(x.recordId) || str(x.sessionId);
		if (hasFile(id)) continue;
		if (isTablessHelperRecord(x)) tablessHelpers.push(id);
		else missingFiles.push(id);
	}
	const dupes = (key: "recordId" | "sessionId") => {
		const seen = new Set<string>();
		const out: string[] = [];
		for (const x of sessions) {
			const v = str(x[key]);
			if (!v) continue;
			if (seen.has(v)) out.push(v);
			seen.add(v);
		}
		return out;
	};
	const knownSessions = new Set(sessions.map((x) => str(x.sessionId)));
	const knownRecords = new Set(sessions.map((x) => str(x.recordId)));
	const orphanSlices: string[] = [];
	for (const t of tabs) {
		const sessionId = str(t.sessionId);
		if (!sessionId) continue;
		const recordId = str(t.recordId);
		const ok = recordId
			? knownRecords.has(recordId) || hasFile(recordId)
			: knownSessions.has(sessionId);
		if (!ok) orphanSlices.push(recordId || sessionId);
	}
	return {
		invalidEntries,
		duplicateRecordIds: dupes("recordId"),
		duplicateSessionIds: dupes("sessionId"),
		missingFiles,
		tablessHelpers,
		orphanSlices,
		sessions: sessions.length,
	};
}

/** Turn a session-index report into INV-3's result. */
export function sessionIndexResult(report: SessionIndexReport): {
	status: InvariantStatus;
	detail: string;
} {
	const problems: string[] = [];
	if (report.invalidEntries > 0)
		problems.push(`${report.invalidEntries} index entries missing recordId/sessionId/agentId`);
	if (report.duplicateRecordIds.length > 0)
		problems.push(`duplicate recordIds: ${report.duplicateRecordIds.join(", ")}`);
	if (report.duplicateSessionIds.length > 0)
		problems.push(`two records for one agent session (I269): ${report.duplicateSessionIds.join(", ")}`);
	if (report.missingFiles.length > 0)
		problems.push(`index entries without disk file: ${report.missingFiles.join(", ")}`);
	if (report.orphanSlices.length > 0)
		problems.push(`tab slices referencing unknown sessions: ${report.orphanSlices.join(", ")}`);
	if (problems.length > 0) return { status: "fail", detail: problems.join("; ") };
	const helpers = report.tablessHelpers.length;
	const exempt =
		helpers > 0
			? ` (${helpers} tab-less helper record${helpers === 1 ? "" : "s"} without a transcript, by design)`
			: "";
	return {
		status: "pass",
		detail: `${report.sessions} index entries all have disk artifacts${exempt}; all tab slices resolve`,
	};
}

/**
 * INV-3 — Persisted-state integrity: saved-session index ⇔ disk artifacts,
 * and per-leaf tab slices reference known sessions. Guards the restore
 * class (blank restored history, session-store split).
 *
 * I269: a record's message file is named by its `recordId` (migrated records
 * have `recordId === sessionId`), and one chat has one record, so `recordId`
 * and `sessionId` are each unique. A tab slice resolves through its
 * `recordId` when it has one, else its `sessionId`.
 *
 * I428: the page script only collects the inputs (records as stored, so a
 * field it forgot can't read as absent); `checkSessionIndex` decides.
 */
const persistedStateIntegrity: Invariant = {
	id: "INV-3",
	name: "Session index ⇔ disk artifacts ⇔ tab slices",
	guards: "restore class (TP-I01/TP-I06, I72)",
	async run(cdp) {
		const awaited = await cdp.evaluate<string>(
			`(async () => {
				const p = window.app.plugins.plugins["${PLUGIN_ID}"];
				const s = p.settings;
				const sessions = s.savedSessions || [];
				const dir = window.app.vault.configDir + "/plugins/${PLUGIN_ID}/sessions";
				let files = [];
				try {
					files = (await window.app.vault.adapter.list(dir)).files.map((f) => f.split("/").pop());
				} catch (e) {
					files = [];
				}
				const tabs = [];
				for (const leaf of s.perLeafTabStates || []) {
					for (const t of leaf.tabs || []) tabs.push({ sessionId: t.sessionId, recordId: t.recordId });
				}
				return JSON.stringify({ sessions, files, tabs });
			})()`,
			{ awaitPromise: true },
		);
		const parsed = JSON.parse(awaited) as {
			sessions: IndexRecord[];
			files: string[];
			tabs: IndexTabSlice[];
		};
		return sessionIndexResult(checkSessionIndex(parsed));
	},
};

/**
 * INV-4 — Agent list completeness. getAvailableAgents() (the source every
 * picker renders from) must contain unique, non-empty ids and include every
 * enabled custom agent. Guards the wiring class (built-in/custom agents
 * absent from dropdown / picker).
 */
const agentListsComplete: Invariant = {
	id: "INV-4",
	name: "Agent pickers' data source is complete",
	guards: "wiring class (I167/I171)",
	async run(cdp) {
		const r = await evalJson<{
			ids: string[];
			customEnabled: string[];
			defaultAgentId: string | null;
		}>(
			cdp,
			`const p = window.app.plugins.plugins["${PLUGIN_ID}"];
			 const ids = p.getAvailableAgents().map((a) => a.id);
			 const customEnabled = (p.settings.customAgents || [])
				.filter((c) => c.enabled !== false)
				.map((c) => c.id);
			 return { ids, customEnabled, defaultAgentId: p.settings.defaultAgentId ?? null };`,
		);
		const problems: string[] = [];
		if (r.ids.length === 0) problems.push("getAvailableAgents() is empty");
		if (new Set(r.ids).size !== r.ids.length) problems.push("duplicate agent ids");
		if (r.ids.some((id) => !id)) problems.push("empty agent id present");
		const missingCustom = r.customEnabled.filter((id) => !r.ids.includes(id));
		if (missingCustom.length > 0)
			problems.push(`enabled custom agents missing: ${missingCustom.join(", ")}`);
		if (r.defaultAgentId && !r.ids.includes(r.defaultAgentId))
			problems.push(`defaultAgentId ${r.defaultAgentId} not in available agents`);
		if (problems.length > 0) return { status: "fail", detail: problems.join("; ") };
		return { status: "pass", detail: `${r.ids.length} agents, unique, custom+default resolved` };
	},
};

/**
 * INV-5 — Notification click reveal path. The onclick's foregrounding
 * mechanism is ChatView.revealOwningLeaf() (revealLeaf + setActiveLeaf);
 * every I52-class fix depends on it. Probes (1) the wiring — the chat view
 * exposes revealOwningLeaf (the missing-leaf-handle class), and (2) the
 * behavior — with another leaf active, revealOwningLeaf() reactivates the
 * chat leaf. The cross-window macOS activation race itself remains
 * human-verified (SF-6 / I52 T-recur repeated clicks).
 */
const notificationRouting: Invariant = {
	id: "INV-5",
	name: "Notification click reveal path (revealOwningLeaf)",
	guards: "notification class (I52 ×3, I168)",
	async run(cdp) {
		const evalTolerant = async (expr: string) => {
			try {
				await cdp.evaluate(expr);
			} catch {
				/* focus-shifting evaluate may drop its response; side effect lands */
			}
		};
		// Wiring check first (read-only).
		const wiring = await evalJson<{ hasLeaf: boolean; hasReveal: boolean }>(
			cdp,
			`const chat = window.app.workspace.getLeavesOfType("${VIEW_TYPE}")[0];
			 return {
				hasLeaf: !!chat,
				hasReveal: !!chat && typeof chat.view.revealOwningLeaf === "function",
			 };`,
		);
		if (!wiring.hasLeaf) {
			return { status: "skip", detail: "no chat view open; wiring unprobeable" };
		}
		if (!wiring.hasReveal) {
			return {
				status: "fail",
				detail: "ChatView does not expose revealOwningLeaf() — notification clicks have no sanctioned foregrounding path",
			};
		}
		// Behavior check: activate a temp leaf, reveal, expect the chat leaf back.
		await evalTolerant(
			`(() => {
				const ws = window.app.workspace;
				const tmp = ws.getLeaf("tab");
				window.__invariantSuiteInv5Leaf = tmp;
				ws.setActiveLeaf(tmp, { focus: true });
				return true;
			})()`,
		);
		await delay(300);
		try {
			await evalTolerant(
				`(() => {
					const chat = window.app.workspace.getLeavesOfType("${VIEW_TYPE}")[0];
					chat.view.revealOwningLeaf();
					return true;
				})()`,
			);
			// revealOwningLeaf resolves async (revealLeaf then setActiveLeaf);
			// poll for the reactivation instead of a single blind read.
			const deadline = Date.now() + 3000;
			let lastActive = "";
			while (Date.now() < deadline) {
				const r = await evalJson<{ active: string }>(
					cdp,
					`const ws = window.app.workspace;
					 return { active: ws.activeLeaf ? ws.activeLeaf.view.getViewType() : "none" };`,
				);
				if (r.active === VIEW_TYPE) {
					return {
						status: "pass",
						detail: "revealOwningLeaf() reactivated the chat leaf from a background state (cross-window OS race stays human-verified per SF-6)",
					};
				}
				lastActive = r.active;
				await delay(100);
			}
			return {
				status: "fail",
				detail: `revealOwningLeaf() did not reactivate the chat leaf (active view stayed ${lastActive})`,
			};
		} finally {
			await evalTolerant(
				`(() => {
					const tmp = window.__invariantSuiteInv5Leaf;
					if (tmp) { tmp.detach(); delete window.__invariantSuiteInv5Leaf; }
					return true;
				})()`,
			);
		}
	},
};

/**
 * INV-6 — Quick-prompt chips carry non-empty labels. Guards the cold-start
 * label race (chips rendered with blank/stale labels before metadataCache
 * resolved).
 */
const quickPromptLabels: Invariant = {
	id: "INV-6",
	name: "Quick-prompt chip labels non-empty",
	guards: "cold-start label race (QP-I27)",
	async run(cdp) {
		const r = await evalJson<{ total: number; empty: number; folderSet: boolean }>(
			cdp,
			`const p = window.app.plugins.plugins["${PLUGIN_ID}"];
			 const labels = Array.from(document.querySelectorAll(".agent-client-quick-prompt-chip-label"));
			 return {
				total: labels.length,
				empty: labels.filter((e) => !(e.textContent || "").trim()).length,
				folderSet: !!p.settings.quickPromptsFolder,
			 };`,
		);
		if (!r.folderSet) return { status: "skip", detail: "no quick-prompts folder configured in this vault" };
		if (r.total === 0)
			return { status: "fail", detail: "quick-prompts folder configured but zero chips rendered" };
		if (r.empty > 0)
			return { status: "fail", detail: `${r.empty}/${r.total} chips have empty labels` };
		return { status: "pass", detail: `${r.total} chips, all labeled` };
	},
};

/**
 * INV-7 — A2UI surface button labels stay inside the button box.
 * Measures a throwaway off-screen replica of a surface (Column and Row)
 * against the LIVE stylesheet, so it asserts real geometry — the layer
 * jsdom cannot reach at all (no layout engine). Read-only with respect to
 * app state: the replica is appended off-screen and removed in the same
 * evaluate, and no plugin/session state is touched. Guards the
 * label-overflow class: a label longer than the panel painting outside the
 * button, or an unbroken label growing the button past the surface card.
 */
const a2uiButtonLabelContainment: Invariant = {
	id: "INV-7",
	name: "A2UI button labels stay inside the button box",
	guards: "label-overflow class (A2UI-I06)",
	async run(cdp) {
		const r = await evalJson<{
			ruleFound: boolean;
			cases: {
				name: string;
				clientWidth: number;
				scrollWidth: number;
				hostWidth: number;
				buttonWidth: number;
				overflowsBox: boolean;
				escapesCard: boolean;
			}[];
		}>(
			cdp,
			`const LONG = "A: a deliberately long choice label that cannot fit on one line in a narrow panel";
			 const UNBROKEN = "Averyveryverylongsingletokenlabelwithnospacesatallthatcannotwrapnormally";
			 const probe = (name, containerClass, width, label) => {
				const host = document.createElement("div");
				host.style.cssText = "position:fixed;left:-9999px;top:0;width:" + width + "px";
				document.body.appendChild(host);
				try {
					const container = document.createElement("div");
					container.className = containerClass;
					host.appendChild(container);
					const b = document.createElement("button");
					b.className = "agent-client-a2ui-button";
					b.textContent = label;
					container.appendChild(b);
					const bw = b.getBoundingClientRect().width;
					const hw = host.getBoundingClientRect().width;
					return {
						name,
						clientWidth: b.clientWidth,
						scrollWidth: b.scrollWidth,
						hostWidth: host.clientWidth,
						buttonWidth: Math.round(bw),
						overflowsBox: b.scrollWidth > b.clientWidth + 1,
						escapesCard: bw > hw + 0.5,
					};
				} finally {
					host.remove();
				}
			 };
			 // Confirm our stylesheet is actually loaded, so a missing-CSS run
			 // cannot pass vacuously on the platform defaults alone.
			 let ruleFound = false;
			 for (const sheet of Array.from(document.styleSheets)) {
				try {
					for (const rule of Array.from(sheet.cssRules)) {
						if (rule.selectorText === ".agent-client-a2ui-button") { ruleFound = true; break; }
					}
				} catch (e) { /* cross-origin sheet; ignore */ }
				if (ruleFound) break;
			 }
			 return {
				ruleFound,
				cases: [
					probe("column/narrow", "agent-client-a2ui-column", 220, LONG),
					probe("column/typical", "agent-client-a2ui-column", 420, LONG),
					probe("row/unbroken-token", "agent-client-a2ui-row", 300, UNBROKEN),
				],
			 };`,
		);
		if (!r.ruleFound) {
			return {
				status: "fail",
				detail: "the .agent-client-a2ui-button rule is not in any loaded stylesheet — plugin CSS did not load (a full window reload is required after a CSS change)",
			};
		}
		const bad = r.cases.filter((c) => c.overflowsBox || c.escapesCard);
		if (bad.length > 0) {
			return {
				status: "fail",
				detail: bad
					.map(
						(c) =>
							`${c.name}: ${c.overflowsBox ? `label needs ${c.scrollWidth}px in a ${c.clientWidth}px box` : `button ${c.buttonWidth}px escapes a ${c.hostWidth}px card`}`,
					)
					.join("; "),
			};
		}
		return {
			status: "pass",
			detail: r.cases
				.map((c) => `${c.name} ${c.scrollWidth}/${c.clientWidth}px contained`)
				.join("; "),
		};
	},
};

/**
 * INV-8 — Idle loading indicator runs no animations.
 *
 * `.agent-client-loading-indicator` is hidden between turns with
 * `visibility: hidden`, which keeps its reserved layout box but does NOT
 * suspend CSS animations in Chromium (only `display: none` does). Before the
 * I198 fix the nine `dotPulse` dots therefore animated continuously for the
 * whole life of every open chat view, idle or not, pinning the compositor at
 * the display refresh rate (measured 120 fps sustained on ProMotion, surfaced
 * by macOS as "Using Significant Energy"). The dots are now the working face
 * ([[Agent Console Working Face]]); the same hazard applies to its layers.
 *
 * jsdom cannot see this: it applies no stylesheets and runs no animations. So
 * the assertion has to happen against real rendered animations in a running
 * Obsidian. Also asserts a reduced-motion opt-out exists.
 *
 * Anti-vacuity: a VISIBLE (working) replica must run exactly the five
 * working-loop layers (chev, ldash, rdash, dotl, dotr; happy animates only
 * in the happy exit). Without that check, a zero for the hidden replica would
 * also be produced by missing keyframes or an unloaded stylesheet.
 */
const FACE_LAYERS = ["chev", "ldash", "rdash", "dotl", "dotr", "happy"];
const WORKING_LOOP_LAYERS = 5;

const idleIndicatorNotAnimating: Invariant = {
	id: "INV-8",
	name: "Idle loading indicator runs no animations",
	guards: "hidden-indicator animation class (I198), working face",
	async run(cdp) {
		const r = await evalJson<{
			ruleFound: boolean;
			reducedMotionFound: boolean;
			hiddenRunning: number;
			visibleRunning: number;
			layers: number;
		}>(
			cdp,
			`const LAYERS = ${JSON.stringify(FACE_LAYERS)};
			 const build = (hidden) => {
				const host = document.createElement("div");
				host.style.cssText = "position:fixed;left:-9999px;top:0;width:400px";
				document.body.appendChild(host);
				try {
					const ind = document.createElement("div");
					ind.className = "agent-client-loading-indicator" + (hidden ? " agent-client-hidden" : "");
					const face = document.createElement("div");
					face.className = "agent-client-working-face";
					for (const name of LAYERS) {
						const l = document.createElement("div");
						l.className = "agent-client-face-layer agent-client-face-" + name;
						face.appendChild(l);
					}
					ind.appendChild(face);
					host.appendChild(ind);
					const all = Array.from(face.querySelectorAll(".agent-client-face-layer"));
					let running = 0;
					for (const l of all) {
						running += l.getAnimations().filter((a) => a.playState === "running").length;
					}
					return { running, count: all.length };
				} finally {
					host.remove();
				}
			 };
			 let ruleFound = false;
			 let reducedMotionFound = false;
			 for (const sheet of Array.from(document.styleSheets)) {
				try {
					for (const rule of Array.from(sheet.cssRules)) {
						if (String(rule.selectorText || "").split(",").map((x) => x.trim()).indexOf(".agent-client-face-layer") >= 0) ruleFound = true;
						if (String(rule.cssText || "").indexOf("prefers-reduced-motion") >= 0) reducedMotionFound = true;
					}
				} catch (e) { /* cross-origin sheet; ignore */ }
			 }
			 const hidden = build(true);
			 const visible = build(false);
			 return {
				ruleFound,
				reducedMotionFound,
				hiddenRunning: hidden.running,
				visibleRunning: visible.running,
				layers: visible.count,
			 };`,
		);
		if (!r.ruleFound) {
			return {
				status: "fail",
				detail:
					"the .agent-client-face-layer rule is not in any loaded stylesheet — plugin CSS did not load (a CSS change needs a FULL window reload, not plugin:reload)",
			};
		}
		if (r.visibleRunning !== WORKING_LOOP_LAYERS) {
			return {
				status: "fail",
				detail: `visible indicator ran ${r.visibleRunning}/${WORKING_LOOP_LAYERS} working-loop animations (of ${r.layers} layers) — probe cannot tell a fix from absent keyframes`,
			};
		}
		if (r.hiddenRunning !== 0) {
			return {
				status: "fail",
				detail: `hidden indicator still runs ${r.hiddenRunning} animation(s) — visibility:hidden does not suspend animations, so the face animates for the life of the view`,
			};
		}
		if (!r.reducedMotionFound) {
			return {
				status: "fail",
				detail:
					"no @media (prefers-reduced-motion: reduce) block in any loaded stylesheet — the infinite animations have no opt-out",
			};
		}
		return {
			status: "pass",
			detail: `hidden 0 running; visible ${r.visibleRunning}/${WORKING_LOOP_LAYERS} working-loop layers running; reduced-motion opt-out present`,
		};
	},
};

/**
 * INV-9 — No element renders two tooltips.
 *
 * The ESLint ban on the JSX `title` attribute (I199) catches AUTHORING. It
 * cannot see a `title` that arrives at runtime: `setAttribute("title", …)`, a
 * spread of agent-supplied props, a third-party library, or a future Obsidian
 * API. This probe closes that gap by asserting the RENDERED outcome — the thing
 * the user actually sees.
 *
 * Two offences, both real:
 *   - `title` + `aria-label` on one element → Obsidian's themed tooltip AND the
 *     OS-native one, styled differently, sometimes saying different things.
 *     That is the I199/I200 defect exactly.
 *   - `title` alone on an interactive element → a single OS-native tooltip,
 *     inconsistent with every other tooltip in the app (SessionHistoryModal's
 *     folder-filter label was this shape).
 *
 * Scope is the plugin's own surfaces. Obsidian core and other plugins use
 * `title` freely and are not ours to police.
 *
 * The probe opens the session-history modal, because the element that motivated
 * I200 only exists while that modal is mounted — a scan of the chat panel alone
 * would report a clean pass without ever looking at it. Opening a modal in a
 * disposable smoke vault is inconsequential; it is closed again afterwards.
 *
 * Self-test: a scan that returns zero because it queried the wrong root, or ran
 * before the UI mounted, is indistinguishable from a clean pass. So the probe
 * plants a synthetic offender first and requires the scanner to find it. If the
 * control does not fire, the result is a FAIL describing the probe as inert
 * rather than a green tick.
 */
const noDuplicateTooltips: Invariant = {
	id: "INV-9",
	name: "No element renders two tooltips",
	guards: "duplicate title + aria-label tooltips (I199 / I200)",
	async run(cdp) {
		// Bring the modal's controls into the DOM. Fire-and-forget like the
		// other command calls; the wait below is what confirms it mounted.
		await cdp.executeCommand(`${PLUGIN_ID}:open-session-history`);
		let modalOpened = true;
		try {
			await cdp.waitForElement(".agent-client-session-history-source-pill", 5000);
		} catch {
			// Not fatal — the chat panel is still worth scanning, but say so
			// rather than reporting full coverage.
			modalOpened = false;
		}

		const SCAN = `
			const INTERACTIVE = 'button, [role="button"], [role="tab"], [role="checkbox"], a[href], input, select, textarea, [tabindex]';
			// The plugin's surfaces: the chat view container, plus any open
			// modal that is one of ours (the modal renders outside the view).
			const roots = Array.from(
				document.querySelectorAll(
					'[data-type="${VIEW_TYPE}"], .modal-container'
				)
			).filter((root) =>
				root.getAttribute("data-type") === "${VIEW_TYPE}" ||
				root.querySelector('[class*="agent-client-"]') !== null
			);
			let scanned = 0;
			const both = [];
			const titleOnly = [];
			for (const root of roots) {
				for (const el of Array.from(root.querySelectorAll(INTERACTIVE))) {
					scanned++;
					const hasTitle = el.hasAttribute("title") && el.getAttribute("title") !== "";
					if (!hasTitle) continue;
					const where =
						el.tagName.toLowerCase() +
						(el.className ? "." + String(el.className).split(" ").join(".") : "") +
						' title="' + el.getAttribute("title") + '"';
					if (el.hasAttribute("aria-label")) {
						both.push(where + ' aria-label="' + el.getAttribute("aria-label") + '"');
					} else {
						titleOnly.push(where);
					}
				}
			}
			return { roots: roots.length, scanned, both, titleOnly };
		`;

		interface Scan {
			roots: number;
			scanned: number;
			both: string[];
			titleOnly: string[];
		}

		// --- positive control: plant an offender, require the scan to see it ---
		const control = await evalJson<Scan>(
			cdp,
			`const host = document.querySelector('[data-type="${VIEW_TYPE}"]');
			 if (host === null) return { roots: 0, scanned: 0, both: [], titleOnly: [] };
			 const probe = document.createElement("button");
			 probe.setAttribute("title", "__inv9_control__");
			 probe.setAttribute("aria-label", "__inv9_control__");
			 probe.setAttribute("data-inv9-control", "");
			 host.appendChild(probe);
			 try { ${SCAN} } finally { probe.remove(); }`,
		);
		const controlSaw = control.both.some((e) => e.includes("__inv9_control__"));
		if (!controlSaw) {
			return {
				status: "fail",
				detail:
					`probe is inert — the scanner did not find its own planted offender ` +
					`(roots=${control.roots}, scanned=${control.scanned}). A zero result ` +
					`from this probe cannot be trusted; fix the root selectors before reading it.`,
			};
		}

		// --- the real scan ---
		const r = await evalJson<Scan>(cdp, SCAN);

		if (await cdp.evaluate<boolean>(`!!document.querySelector(".modal-close-button")`)) {
			await cdp.evaluate(`document.querySelector(".modal-close-button").click()`);
		}

		const coverage =
			`roots=${r.roots}, interactive elements scanned=${r.scanned}` +
			(modalOpened ? ", session-history modal included" : ", session-history modal NOT open");

		if (r.both.length > 0 || r.titleOnly.length > 0) {
			const lines = [
				r.both.length > 0
					? `title + aria-label (two tooltips): ${r.both.join(" | ")}`
					: "",
				r.titleOnly.length > 0
					? `title only (OS-native tooltip, inconsistent): ${r.titleOnly.join(" | ")}`
					: "",
			].filter(Boolean);
			return {
				status: "fail",
				detail: `${lines.join("; ")} — route through attachTooltip (ui/shared/useTooltip). [${coverage}]`,
			};
		}

		return {
			status: "pass",
			detail: `no title attribute on any plugin-owned interactive element [${coverage}]`,
		};
	},
};

/**
 * INV-10 — Vertical tab rail keys carry no `aria-label`.
 *
 * Obsidian shows any `aria-label` as a hover tooltip. On the rail that tooltip
 * doubles the piano-key flyout (it did in the studio mock), so keys take their
 * name from `aria-labelledby` and nothing inside a key may carry an
 * aria-label ([[Agent Console Vertical Tab Rail]] § Accessibility). Asserts the
 * rendered outcome, so a future child (an icon, a badge) that brings its own
 * label is caught.
 *
 * Also fails when the key list itself carries an aria-label (an Obsidian
 * "Tab list" tooltip over the whole rail, smoke H2) or an inactive key that
 * isn't hovered or tapped has a filled background (Obsidian's
 * `button:not(.clickable-icon)` fill winning over the rail's reset, smoke H1).
 * A community theme that styles buttons more specifically than the rail's
 * reset fails it too – intended: the rail no longer matches the theme.
 *
 * Skips when no rail is rendered (Tab display is Horizontal). Self-test: plants
 * an offending key, a labelled list and a filled key in the live rail and
 * requires the scan to find all three.
 */
const railKeysHaveNoAriaLabel: Invariant = {
	id: "INV-10",
	name: "Tab rail keys carry no aria-label and follow the theme",
	guards: "tooltip doubling the rail flyout (vertical tab rail)",
	async run(cdp) {
		const SCAN = `
			const keys = Array.from(document.querySelectorAll(
				'[data-type="${VIEW_TYPE}"] .agent-client-tab-rail-key'
			));
			const offenders = [];
			for (const k of keys) {
				const bad = [k, ...Array.from(k.querySelectorAll("*"))].filter(
					(el) => el.hasAttribute("aria-label") || (el.hasAttribute("title") && el.getAttribute("title") !== "")
				);
				if (bad.length > 0) offenders.push((k.getAttribute("data-tab-id") ?? "?") + ": " + bad.map((el) => el.tagName.toLowerCase() + "." + String(el.className).split(" ").join(".")).join(", "));
			}
			const named = keys.filter((k) => {
				const id = k.getAttribute("aria-labelledby");
				const el = id ? document.getElementById(id) : null;
				return el !== null && (el.textContent ?? "").trim() !== "";
			}).length;
			// The key list itself must not carry an aria-label either (smoke H2:
			// a "Tab list" tooltip over the rail), and an inactive key must take
			// the theme's transparent background, not Obsidian's button fill
			// (smoke H1: button:not(.clickable-icon) out-ranked the reset).
			for (const list of Array.from(document.querySelectorAll('[data-type="${VIEW_TYPE}"] .agent-client-tab-rail-list'))) {
				if (list.hasAttribute("aria-label") || list.hasAttribute("title")) offenders.push("tablist: aria-label/title on the key list");
			}
			const filled = keys.filter((k) => !k.classList.contains("is-active") && !(k.closest(".agent-client-tab-rail-row") ?? k).matches(":hover") && !k.classList.contains("mobile-tap") && getComputedStyle(k).backgroundColor !== "rgba(0, 0, 0, 0)").map((k) => (k.getAttribute("data-tab-id") ?? "?") + " bg=" + getComputedStyle(k).backgroundColor);
			return { rails: document.querySelectorAll('[data-type="${VIEW_TYPE}"] .agent-client-tab-rail').length, keys: keys.length, named, offenders, filled };
		`;
		interface Scan {
			rails: number;
			keys: number;
			named: number;
			offenders: string[];
			filled: string[];
		}
		const first = await evalJson<Scan>(cdp, SCAN);
		if (first.rails === 0) {
			return {
				status: "skip",
				detail: "no tab rail rendered (Tab display is Horizontal)",
			};
		}
		const control = await evalJson<Scan>(
			cdp,
			`const list = document.querySelector('[data-type="${VIEW_TYPE}"] .agent-client-tab-rail-list');
			 const probe = document.createElement("button");
			 probe.className = "agent-client-tab-rail-key";
			 probe.setAttribute("data-tab-id", "__inv10_control__");
			 probe.setAttribute("aria-label", "__inv10_control__");
			 const filled = document.createElement("button");
			 filled.className = "agent-client-tab-rail-key";
			 filled.setAttribute("data-tab-id", "__inv10_filled__");
			 filled.style.setProperty("background-color", "rgb(1, 2, 3)");
			 list.appendChild(probe);
			 list.appendChild(filled);
			 // Restore the list's own label afterwards (not remove it): a real
			 // label must still be there for the decisive scan below.
			 const priorLabel = list.getAttribute("aria-label");
			 list.setAttribute("aria-label", "__inv10_list__");
			 try { ${SCAN} } finally {
				 probe.remove();
				 filled.remove();
				 if (priorLabel === null) list.removeAttribute("aria-label");
				 else list.setAttribute("aria-label", priorLabel);
			 }`,
		);
		const sawKey = control.offenders.some((o) => o.startsWith("__inv10_control__"));
		const sawList = control.offenders.some((o) => o.startsWith("tablist"));
		const sawFill = control.filled.some((o) => o.startsWith("__inv10_filled__"));
		if (!sawKey || !sawList || !sawFill) {
			return {
				status: "fail",
				detail: `probe is inert — the scanner missed a planted offender (key=${sawKey}, list=${sawList}, fill=${sawFill}, keys=${control.keys})`,
			};
		}
		const r = await evalJson<Scan>(cdp, SCAN);
		if (r.offenders.length > 0) {
			return {
				status: "fail",
				detail: `rail keys with an aria-label or title inside (Obsidian tooltip doubles the flyout): ${r.offenders.join(" | ")}`,
			};
		}
		if (r.filled.length > 0) {
			return {
				status: "fail",
				detail: `inactive rail keys with a filled background (theme mismatch): ${r.filled.join(" | ")}`,
			};
		}
		if (r.named !== r.keys) {
			return {
				status: "fail",
				detail: `${r.keys - r.named} of ${r.keys} rail keys have no aria-labelledby name`,
			};
		}
		return {
			status: "pass",
			detail: `${r.keys} rail keys, none with an aria-label or title; every key named via aria-labelledby`,
		};
	},
};

/**
 * INV-11 — A scrolled-up chat keeps its reading position while text reflows.
 *
 * While a tab isn't pinned to the bottom, useAutoScrollPin sets
 * `data-scroll-anchoring` on the scroller and styles.css turns native scroll
 * anchoring back on (I357). Measured on throwaway off-screen replicas built
 * with the real classes, against the LIVE stylesheet, removed in the same
 * evaluate; no plugin or session state is touched. Three cases:
 *   - a pane drag (narrow, wide, back) with the view mid-transcript;
 *   - a tool row above the view top growing;
 *   - a reply streaming in above the trailing elements (copy actions,
 *     loading indicator) with the block's own paragraphs excluded, so the
 *     trailing elements are the only fallback anchor: the view must not
 *     follow the stream.
 * Anti-vacuity: the same replicas without the attribute (and the stream
 * case with the trailing elements allowed) must drift, so a missing rule or
 * an engine that ignores anchoring can't pass.
 */
const scrolledUpReadingPositionHolds: Invariant = {
	id: "INV-11",
	name: "A scrolled-up chat keeps its reading position through reflow",
	guards: "scroll-anchoring class (I357)",
	async run(cdp) {
		const r = await evalJson<{
			ruleFound: boolean;
			dragOff: { max: number; final: number };
			dragOn: { max: number; final: number };
			growOff: { max: number };
			growOn: { max: number };
			streamGuarded: { landed: boolean; max: number };
			streamUnguarded: { landed: boolean; max: number };
		}>(
			cdp,
			`const ATTR = "data-scroll-anchoring";
const words = "the quick brown fox jumps over the lazy dog while the agent reads files and writes notes about scroll anchoring in long chats".split(" ");
const sentence = (n, k) => Array.from({ length: n }, (_, i) => words[(i * 7 + k) % words.length]).join(" ") + ".";
const build = (rows, paras, lastParas, anchoring) => {
	const view = document.createElement("div");
	view.className = "agent-client-chat-view-container";
	view.style.cssText = "position:fixed;left:-20000px;top:0;width:460px;height:400px;display:flex;flex-direction:column;pointer-events:none;";
	const sc = document.createElement("div");
	sc.className = "agent-client-chat-view-messages";
	if (anchoring) sc.setAttribute(ATTR, "");
	const content = document.createElement("div");
	content.className = "agent-client-chat-content";
	for (let r = 0; r < rows; r++) {
		const row = document.createElement("div");
		row.className = "agent-client-message-row";
		row.setAttribute("data-message-id", "inv11-" + r);
		const rend = document.createElement("div");
		rend.className = "agent-client-message-renderer agent-client-message-assistant";
		const tool = document.createElement("div");
		tool.className = "agent-client-inv11-tool";
		tool.textContent = "Read File";
		rend.appendChild(tool);
		const md = document.createElement("div");
		md.className = "agent-client-markdown-text-renderer markdown-rendered";
		const n = r === rows - 1 ? lastParas : paras;
		for (let p = 0; p < n; p++) {
			const el = document.createElement("p");
			el.textContent = "r" + r + "p" + p + " " + sentence(20 + ((r * 3 + p * 5) % 30), r + p);
			md.appendChild(el);
		}
		rend.appendChild(md);
		const actions = document.createElement("div");
		actions.className = "agent-client-message-actions";
		const btn = document.createElement("button");
		btn.textContent = "c";
		actions.appendChild(btn);
		rend.appendChild(actions);
		row.appendChild(rend);
		content.appendChild(row);
	}
	sc.appendChild(content);
	const loading = document.createElement("div");
	loading.className = "agent-client-loading-indicator";
	loading.textContent = "...";
	sc.appendChild(loading);
	view.appendChild(sc);
	document.body.appendChild(view);
	return { view, sc, content };
};
const firstVisible = (sc, scope) => {
	const top = sc.getBoundingClientRect().top;
	return Array.from(scope.querySelectorAll("p")).find((p) => p.getBoundingClientRect().top >= top);
};
const offsetOf = (sc, el) => el.getBoundingClientRect().top - sc.getBoundingClientRect().top;
// A pane drag: narrow, wide, back, one width per step.
const drag = (anchoring) => {
	const { view, sc } = build(60, 4, 4, anchoring);
	try {
		sc.scrollTop = Math.round(sc.scrollHeight * 0.5);
		const target = firstVisible(sc, sc);
		const base = offsetOf(sc, target);
		const widths = [];
		for (let w = 460; w >= 300; w -= 8) widths.push(w);
		for (let w = 300; w <= 620; w += 8) widths.push(w);
		for (let w = 620; w >= 460; w -= 8) widths.push(w);
		let max = 0;
		for (const w of widths) {
			view.style.width = w + "px";
			max = Math.max(max, Math.abs(offsetOf(sc, target) - base));
		}
		return { max: Math.round(max), final: Math.round(Math.abs(offsetOf(sc, target) - base)) };
	} finally {
		view.remove();
	}
};
// A tool row above the view top grows (status updates, output).
const growAbove = (anchoring) => {
	const { view, sc, content } = build(30, 4, 4, anchoring);
	try {
		const row = content.children[20];
		sc.scrollTop = row.offsetTop + 40;
		const target = firstVisible(sc, row);
		const base = offsetOf(sc, target);
		const tool = row.querySelector(".agent-client-inv11-tool");
		let max = 0;
		for (let i = 0; i < 20; i++) {
			tool.textContent += " more output line";
			max = Math.max(max, Math.abs(offsetOf(sc, target) - base));
		}
		return { max: Math.round(max) };
	} finally {
		view.remove();
	}
};
// A reply streams in above the trailing elements (copy actions, loading
// indicator). The block's own paragraphs are excluded as anchors, so the
// trailing elements are the only fallback: without their exclusion the
// view would follow the stream.
const streamPastTrailing = (allowTrailing) => {
	const { view, sc, content } = build(12, 4, 30, true);
	try {
		const md = content.lastElementChild.querySelector(".agent-client-markdown-text-renderer");
		md.style.overflowAnchor = "none";
		if (allowTrailing) {
			for (const el of view.querySelectorAll(".agent-client-message-actions, .agent-client-loading-indicator")) el.style.overflowAnchor = "auto";
		}
		const want = sc.scrollHeight - sc.clientHeight - 60;
		sc.scrollTop = want;
		const landed = Math.abs(sc.scrollTop - want) < 1;
		const target = firstVisible(sc, md);
		const key = target.textContent;
		const base = offsetOf(sc, target);
		let texts = Array.from(md.querySelectorAll("p")).map((p) => p.textContent);
		let max = 0;
		for (let i = 0; i < 20; i++) {
			texts = texts.concat(["new " + i + " " + sentence(25, i)]);
			const staging = document.createElement("div");
			for (const t of texts) {
				const p = document.createElement("p");
				p.textContent = t;
				staging.appendChild(p);
			}
			md.replaceChildren(...Array.from(staging.childNodes));
			const now = Array.from(md.querySelectorAll("p")).find((p) => p.textContent === key);
			max = Math.max(max, Math.abs(offsetOf(sc, now) - base));
		}
		return { landed, max: Math.round(max) };
	} finally {
		view.remove();
	}
};
let ruleFound = false;
for (const sheet of Array.from(document.styleSheets)) {
	try {
		for (const rule of Array.from(sheet.cssRules)) {
			if (rule.selectorText && rule.selectorText.includes("[" + ATTR + "]")) { ruleFound = true; break; }
		}
	} catch (e) { /* cross-origin sheet */ }
	if (ruleFound) break;
}
return {
	ruleFound,
	dragOff: drag(false),
	dragOn: drag(true),
	growOff: growAbove(false),
	growOn: growAbove(true),
	streamGuarded: streamPastTrailing(false),
	streamUnguarded: streamPastTrailing(true),
};
`,
		);
		if (!r.ruleFound) {
			return {
				status: "fail",
				detail: "no [data-scroll-anchoring] rule in any loaded stylesheet — plugin CSS did not load (a full window reload is required after a CSS change)",
			};
		}
		if (r.dragOff.max <= 200 || r.growOff.max <= 20 || r.streamUnguarded.max <= 20) {
			return {
				status: "fail",
				detail: `controls didn't drift (drag ${r.dragOff.max}px, growth ${r.growOff.max}px, unguarded stream ${r.streamUnguarded.max}px), so the probe can't see the bug it guards`,
			};
		}
		const problems: string[] = [];
		// Mid-drag the anchor can be a multi-line paragraph straddling the
		// view top, which rewraps around the reading point: measured 36 px
		// peak (back to 0). The end position is the real bar.
		if (r.dragOn.final > 4 || r.dragOn.max > 48) {
			problems.push(`pane drag moved the reading point ${r.dragOn.max}px (end ${r.dragOn.final}px)`);
		}
		if (r.growOn.max > 1) problems.push(`growth above moved it ${r.growOn.max}px`);
		if (!r.streamGuarded.landed) problems.push("stream case couldn't place the view (clamped)");
		if (r.streamGuarded.max > 1) {
			problems.push(`the view followed a streaming reply ${r.streamGuarded.max}px (a trailing element became the anchor)`);
		}
		if (problems.length > 0) return { status: "fail", detail: problems.join("; ") };
		return {
			status: "pass",
			detail: `drag ${r.dragOff.max}px -> ${r.dragOn.max}px max, ${r.dragOn.final}px at the end; growth above ${r.growOff.max}px -> ${r.growOn.max}px; stream past trailing elements ${r.streamUnguarded.max}px unguarded -> ${r.streamGuarded.max}px`,
		};
	},
};

/**
 * INV-12 — Chat content stays out of the window's drag map (I51).
 *
 * Obsidian gives buttons, icons and inputs `-webkit-app-region: no-drag`,
 * and Electron does not clip those rectangles to their scroll container. A
 * tool-call row scrolled up under the title bar therefore cut a hole in the
 * drag strip above the chat leaf. styles.css resets those controls to
 * `initial` (Chromium ignores a declared `none` here) inside the view's
 * `.view-content`; this probe checks the live computed result.
 *
 * 1. Replica: one element per Obsidian no-drag target, mounted out of flow
 *    inside the real `.view-content` so ancestor-qualified rules match.
 * 2. Live scan (with a planted self-test): nothing in `.view-content`
 *    computes to `no-drag` or `drag`.
 * 3. Stylesheet coverage: every `no-drag` rule in Obsidian's own app.css is
 *    either covered by the I51 rule or on an exact-string allowlist of
 *    selectors that can't match inside the leaf. Theme, snippet and plugin
 *    rules are reported as warnings in the pass detail.
 */

/** Obsidian no-drag targets the I51 rule in styles.css resets. Keep in sync. */
export const I51_TARGETS = [
	"button",
	".clickable-icon",
	".text-icon-button",
	"select",
	".combobox-button",
	".dropdown",
	"textarea",
	"input",
	".multi-select-container",
	".checkbox-container",
];

/**
 * Obsidian app.css no-drag selectors that cannot match inside the chat
 * view's `.view-content` (title bar, tab headers, sidebar toggles, resize
 * handles, menus, modals, starter screen). Exact strings, read live from
 * Obsidian 1.15.1 on 2026-12-14.
 */
export const I51_ALLOWLIST = new Set([
	".is-hidden-frameless:not(.starter, .is-popout-modal) .titlebar",
	".is-hidden-frameless:not(.is-fullscreen):not(.mod-macos) .workspace-tabs.mod-top-left-space .workspace-tab-header-container::before",
	".is-hidden-frameless:not(.is-fullscreen):not(.mod-macos) .workspace-tabs.mod-top-right-space .workspace-tab-header-container::after",
	"body.is-frameless > .app-container ~ *",
	"body.is-frameless .modal",
	".titlebar-button",
	".workspace-leaf-resize-handle",
	".workspace-tab-header-container .workspace-tab-header",
	".workspace-tab-header-tab-list",
	".workspace-tab-header-new-tab",
	".mod-primary-split .workspace-tab-header-container .workspace-tab-header-container-inner",
	".mod-secondary-split .workspace-tab-header-container .workspace-tab-header-container-inner",
	".workspace .mod-root .workspace-tab-header",
	".sidebar-toggle-button",
	".menu",
	".open-vault-options .back-button",
	".setting-item.mod-change-language",
	".recent-vaults-list-item",
]);

const OBSIDIAN_SHEET = /^app:\/\/obsidian\.md\//;

/** Split on top-level commas (not inside parentheses or brackets). */
export function splitSelectorList(list: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let cur = "";
	for (const ch of list) {
		if (ch === "(" || ch === "[") depth++;
		else if (ch === ")" || ch === "]") depth--;
		if (ch === "," && depth === 0) {
			out.push(cur.trim());
			cur = "";
		} else cur += ch;
	}
	if (cur.trim()) out.push(cur.trim());
	return out;
}

/** The rightmost compound selector (after the last top-level combinator). */
export function rightmostCompound(selector: string): string {
	let depth = 0;
	let start = 0;
	for (let i = 0; i < selector.length; i++) {
		const ch = selector[i];
		if (ch === "(" || ch === "[") depth++;
		else if (ch === ")" || ch === "]") depth--;
		else if (
			depth === 0 &&
			(ch === " " || ch === ">" || ch === "+" || ch === "~")
		)
			start = i + 1;
	}
	return selector.slice(start).trim();
}

/** Specificity [ids, classes+attrs+pseudo-classes, tags+pseudo-elements]. */
export function specificity(selector: string): [number, number, number] {
	let a = 0;
	let b = 0;
	let c = 0;
	let s = selector;
	// :not()/:is()/:has() take their most specific argument; :where() adds 0.
	s = s.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, "");
	s = s.replace(
		/:(not|is|has)\(((?:[^()]|\([^()]*\))*)\)/g,
		(_m, _fn, args: string) => {
			const best = splitSelectorList(args)
				.map(specificity)
				.sort(
					(x, y) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2],
				)[0] ?? [0, 0, 0];
			a += best[0];
			b += best[1];
			c += best[2];
			return "";
		},
	);
	s = s.replace(/\[[^\]]*\]/g, () => {
		b++;
		return "";
	});
	s = s.replace(/::[\w-]+/g, () => {
		c++;
		return "";
	});
	s = s.replace(/#[\w-]+/g, () => {
		a++;
		return "";
	});
	s = s.replace(/[.:][\w-]+/g, () => {
		b++;
		return "";
	});
	for (const part of s.split(/[\s>+~]+/)) {
		if (/^[a-zA-Z][\w-]*/.test(part)) c++;
	}
	return [a, b, c];
}

const lessThan = (x: [number, number, number], y: [number, number, number]) =>
	x[0] !== y[0] ? x[0] < y[0] : x[1] !== y[1] ? x[1] < y[1] : x[2] < y[2];

/** True when the I51 rule wins over this no-drag selector for its targets. */
export function isCovered(selector: string, important: boolean): boolean {
	if (important) return false;
	const right = rightmostCompound(selector);
	const hitsTarget = I51_TARGETS.some((t) =>
		t.startsWith(".")
			? new RegExp(`\\${t}(?![\\w-])`).test(right)
			: new RegExp(`^${t}(?![\\w-])`).test(right),
	);
	return hitsTarget && lessThan(specificity(selector), [0, 3, 1]);
}

export interface NoDragRule {
	href: string | null;
	selectorText: string;
	important: boolean;
}

export interface CoverageReport {
	failures: string[];
	warnings: string[];
}

/** Classify every no-drag selector: covered, allowlisted, or uncovered. */
export function classifyNoDragRules(rules: NoDragRule[]): CoverageReport {
	const failures: string[] = [];
	const warnings: string[] = [];
	for (const rule of rules) {
		const own = rule.href !== null && OBSIDIAN_SHEET.test(rule.href);
		for (const sel of splitSelectorList(rule.selectorText)) {
			if (I51_ALLOWLIST.has(sel) || isCovered(sel, rule.important))
				continue;
			if (own) failures.push(sel);
			else warnings.push(`${sel} (${rule.href ?? "inline sheet"})`);
		}
	}
	return { failures, warnings };
}

export const isObsidianSheet = (href: string | null) =>
	href !== null && OBSIDIAN_SHEET.test(href);

const I51_FIX_HINT =
	"If this selector can match inside the chat view's .view-content, add its tag or class to the I51 rule in styles.css and the probe's list; otherwise add the exact string to the allowlist.";

const chatContentStaysOutOfDragMap: Invariant = {
	id: "INV-12",
	name: "Chat content stays out of the window drag map",
	guards: "title-bar drag dead above the chat leaf (I51)",
	async run(cdp) {
		const FIND = `const all = Array.from(document.querySelectorAll('.workspace-leaf-content[data-type="${VIEW_TYPE}"] > .view-content'));
			const vc = all.find((e) => e.offsetParent !== null) ?? all[0] ?? null;`;
		const region = `const region = (el) => getComputedStyle(el).getPropertyValue("-webkit-app-region").trim();`;

		// 1. Replica, out of flow so the chat's layout and scroll don't move.
		const replica = await evalJson<{ noLeaf?: true; bad: string[] }>(
			cdp,
			`${FIND} ${region}
			if (!vc) return { noLeaf: true, bad: [] };
			const wrap = document.createElement("div");
			wrap.setAttribute("style", "position:absolute;left:-10000px;top:0;width:1px;height:1px;overflow:hidden;pointer-events:none");
			const targets = ${JSON.stringify(I51_TARGETS)};
			try {
				for (const t of targets) {
					const el = t.startsWith(".") ? document.createElement("div") : document.createElement(t);
					if (t.startsWith(".")) el.className = t.slice(1);
					if (t === "input") el.setAttribute("type", "text");
					el.setAttribute("data-i51", t);
					wrap.appendChild(el);
				}
				vc.appendChild(wrap);
				return { bad: Array.from(wrap.children).filter((el) => region(el) === "no-drag").map((el) => el.getAttribute("data-i51")) };
			} finally { wrap.remove(); }`,
		);
		if (replica.noLeaf) {
			return {
				status: "fail",
				detail: "no chat leaf (the runner should have opened one)",
			};
		}

		// 2. Live scan, with a planted offender proving the scan sees it.
		const SCAN = `${FIND} ${region}
			const bad = [];
			for (const el of Array.from(vc.querySelectorAll("*"))) {
				const v = region(el);
				if (v === "no-drag" || v === "drag") bad.push(el.tagName.toLowerCase() + "." + String(el.className).trim().split(/\\s+/).join(".") + " = " + v);
			}`;
		const planted = await evalJson<{ seen: boolean }>(
			cdp,
			`const plant = document.createElement("span"); plant.className = "__inv12_plant__"; plant.setAttribute("style", "-webkit-app-region: no-drag");
			try {
				${SCAN.replace("const bad = [];", `vc.appendChild(plant); const bad = [];`)}
				return { seen: bad.some((b) => b.includes("__inv12_plant__")) };
			} finally { plant.remove(); }`,
		);
		if (!planted.seen) {
			return {
				status: "fail",
				detail: "probe is inert: the live scan missed a planted no-drag span",
			};
		}
		const live = await evalJson<{ bad: string[]; count: number }>(
			cdp,
			`${SCAN} return { bad: bad.slice(0, 5), count: bad.length };`,
		);

		// 3. Stylesheet coverage.
		const sheets = await evalJson<{ rules: NoDragRule[]; skipped: number }>(
			cdp,
			`const rules = []; let skipped = 0;
			const walk = (list, href) => {
				for (const r of Array.from(list)) {
					if (r.styleSheet) { try { walk(r.styleSheet.cssRules, r.styleSheet.href); } catch (e) { skipped++; } continue; }
					if (r.cssRules && !r.style) { walk(r.cssRules, href); continue; }
					if (!r.style) continue;
					const prop = r.style.getPropertyValue("-webkit-app-region") ? "-webkit-app-region" : "app-region";
					if (r.style.getPropertyValue(prop).trim() !== "no-drag") continue;
					rules.push({ href, selectorText: r.selectorText, important: r.style.getPropertyPriority(prop) === "important" });
				}
			};
			for (const s of Array.from(document.styleSheets)) { try { walk(s.cssRules, s.href); } catch (e) { skipped++; } }
			return { rules, skipped };`,
		);
		const selfTest = sheets.rules.some(
			(r) =>
				splitSelectorList(r.selectorText).includes("button") &&
				isObsidianSheet(r.href),
		);
		if (!selfTest) {
			return {
				status: "fail",
				detail: "probe is inert: the stylesheet scan did not find Obsidian's own button no-drag rule in app.css",
			};
		}
		const coverage = classifyNoDragRules(sheets.rules);

		const failures: string[] = [];
		if (replica.bad.length > 0)
			failures.push(`replica still no-drag: ${replica.bad.join(", ")}`);
		if (live.count > 0)
			failures.push(
				`${live.count} chat element(s) in the drag map, first: ${live.bad.join("; ")}`,
			);
		if (coverage.failures.length > 0) {
			failures.push(
				`uncovered Obsidian no-drag rule(s): ${coverage.failures.join(" | ")}. ${I51_FIX_HINT}`,
			);
		}
		const tail =
			`${sheets.rules.length} no-drag rule(s) scanned, ${sheets.skipped} sheet(s) unreadable` +
			(coverage.warnings.length > 0
				? `; warnings (theme/plugin): ${coverage.warnings.join(" | ")}`
				: "");
		return failures.length > 0
			? { status: "fail", detail: `${failures.join("; ")}. ${tail}` }
			: {
					status: "pass",
					detail: `replica and live chat clear of the drag map; ${tail}`,
				};
	},
};

/** Chat view must exist before DOM probes run. */
export async function ensureChatViewOpen(cdp: Cdp): Promise<void> {
	const count = await cdp.evaluate<number>(
		`window.app.workspace.getLeavesOfType("${VIEW_TYPE}").length`,
	);
	if (count === 0) {
		await cdp.executeCommand(`${PLUGIN_ID}:open-chat-view`);
	}
	await cdp.waitForElement(".agent-client-chat-input-textarea", 10000);
}

export const invariants: Invariant[] = [
	composerFocusNewChat,
	keymapScopeBalance,
	persistedStateIntegrity,
	agentListsComplete,
	notificationRouting,
	quickPromptLabels,
	a2uiButtonLabelContainment,
	idleIndicatorNotAnimating,
	noDuplicateTooltips,
	railKeysHaveNoAriaLabel,
	scrolledUpReadingPositionHolds,
	chatContentStaysOutOfDragMap,
];
