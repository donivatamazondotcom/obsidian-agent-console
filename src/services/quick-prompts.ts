/**
 * quick-prompts — the Quick Prompts library service.
 *
 * `QuickPromptLibrary` keeps an in-memory list of parsed prompts, refreshed on
 * folder changes so adding/editing/removing a `.md` file makes the prompt
 * appear/update/disappear with no plugin restart. It is decoupled from
 * Obsidian via the `QuickPromptSource` port, so the scan/watch/reconcile logic
 * is unit-testable without an Obsidian harness (T05). `VaultQuickPromptSource`
 * is the real adapter over the Vault API + metadata cache.
 *
 * Pure parse/label/id/folder logic lives in `quick-prompts-logic`.
 * See [[Agent Console Quick Prompts and Workflows]] § Storage / § Architecture.
 */

import {
	TFile,
	getFrontMatterInfo,
	normalizePath,
	parseYaml,
	type EventRef,
} from "obsidian";
import type AgentClientPlugin from "../plugin";
import {
	buildNewPromptNote,
	buildQuickPrompt,
	deriveFilenameBase,
	disambiguateFilename,
	isQuickPromptFile,
	normalizeRenameLabel,
	promptFrontmatter,
	sortQuickPrompts,
} from "./quick-prompts-logic";
import type { QuickPrompt, QuickPromptFileInput } from "../types/quick-prompt";
import { getLogger } from "../utils/logger";
import {
	parseQuickPromptUri,
	type QuickPromptUriParse,
} from "../utils/quick-prompt-uri";

/**
 * Source of quick-prompt files. The adapter is responsible for folder scoping,
 * reading frontmatter + body, and emitting a change signal when anything in
 * the folder changes.
 */
export interface QuickPromptSource {
	/** Load all (folder-scoped) candidate prompt files with frontmatter + body. */
	load(): Promise<QuickPromptFileInput[]>;
	/** Subscribe to folder changes. Returns an unsubscribe fn. */
	onChange(cb: () => void): () => void;
}

/**
 * In-memory quick-prompt library with live reconcile-on-watch.
 */
export class QuickPromptLibrary {
	private prompts: QuickPrompt[] = [];
	private listeners = new Set<() => void>();
	private unsubscribeSource: (() => void) | null = null;
	/** Guards against an older slow refresh clobbering a newer one. */
	private refreshSeq = 0;
	/** Set once any refresh has assigned `prompts` (I494). */
	private hasLoaded = false;
	private destroyed = false;
	/**
	 * Settles once, on the first scan's outcome, to wake links waiting in
	 * `whenReady` (I494). Created here, not in `init()`, because Obsidian can
	 * dispatch a startup link before the `onLayoutReady` callback that calls
	 * `init()` has run.
	 */
	private firstScan: Promise<FirstScanState>;
	private settleFirstScan!: (state: FirstScanState) => void;

	constructor(private source: QuickPromptSource) {
		this.firstScan = new Promise<FirstScanState>((resolve) => {
			let settled = false;
			this.settleFirstScan = (state) => {
				if (settled) return;
				settled = true;
				resolve(state);
			};
		});
	}

	/**
	 * Wait, at most `timeoutMs`, for the first scan (I494). Returns at once
	 * when a scan has already loaded or the library was destroyed. Never
	 * rejects.
	 */
	async whenReady(
		timeoutMs: number,
		sleep: (ms: number) => Promise<void>,
	): Promise<WhenReadyState> {
		if (this.destroyed) return "destroyed";
		if (this.hasLoaded) return "loaded";
		const state = await Promise.race<WhenReadyState>([
			this.firstScan,
			sleep(timeoutMs).then(() => "timeout" as const),
		]);
		if (this.destroyed) return "destroyed";
		// A failed first scan followed by a good one (or a timeout that a scan
		// beat by a tick) counts as loaded.
		return this.hasLoaded ? "loaded" : state;
	}

	/** Initial scan + start watching. Idempotent re-entrancy is guarded by seq. */
	async init(): Promise<void> {
		// Subscribe BEFORE the initial scan so a change event that fires while
		// the first scan is in flight is not dropped (QP-I26). Frontmatter comes
		// from each note's text (I494), so the first scan no longer depends on
		// the metadata cache; the subscriptions only trigger rescans. The
		// refreshSeq guard makes the newest scan win regardless of resolution
		// order.
		this.unsubscribeSource = this.source.onChange(() => {
			void this.refresh();
		});
		await this.refresh();
	}

	private async refresh(): Promise<void> {
		const seq = ++this.refreshSeq;
		let files: QuickPromptFileInput[];
		try {
			files = await this.source.load();
		} catch (error) {
			getLogger().error("[QuickPrompts] load failed", error);
			// Only the newest refresh may end a link's wait as failed.
			if (seq === this.refreshSeq) this.settleFirstScan("failed");
			return;
		}
		// A newer refresh started while we awaited — discard this stale result.
		if (seq !== this.refreshSeq) return;
		this.prompts = sortQuickPrompts(files.map(buildQuickPrompt));
		this.hasLoaded = true;
		this.settleFirstScan("loaded");
		this.notify();
	}

	/** Current parsed prompts (snapshot). */
	getPrompts(): QuickPrompt[] {
		return this.prompts;
	}

	/** Force a re-scan (e.g. after the configured folder changes in settings). */
	async rescan(): Promise<void> {
		await this.refresh();
	}

	/** Subscribe to library changes (re-scans). Returns an unsubscribe fn. */
	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private notify(): void {
		for (const listener of this.listeners) {
			try {
				listener();
			} catch (error) {
				getLogger().error("[QuickPrompts] listener error", error);
			}
		}
	}

	destroy(): void {
		this.destroyed = true;
		this.settleFirstScan("destroyed");
		this.unsubscribeSource?.();
		this.unsubscribeSource = null;
		this.listeners.clear();
	}
}

type FirstScanState = "loaded" | "failed" | "destroyed";
export type WhenReadyState = FirstScanState | "timeout";

export type ResolvedUriPrompt =
	| QuickPromptUriParse<QuickPrompt>
	/** The library hasn't read the prompts (scan failed or outlasted the wait). */
	| { kind: "not-ready" }
	/** The plugin unloaded while the link waited. */
	| { kind: "gone" };

/**
 * Parse a quick-prompt link once the library has read the vault's prompts
 * (I494). A link that starts a vault arrives before the first scan finishes;
 * it waits up to `timeoutMs` for that scan. When the scan failed or didn't
 * finish, a link whose prompt isn't found gets `not-ready` rather than
 * `unknown-prompt`, because the plugin can't tell that the id is wrong.
 */
export async function resolveUriPrompt(
	params: Record<string, string | undefined>,
	library: QuickPromptLibrary,
	opts: { timeoutMs: number; sleep: (ms: number) => Promise<void> },
): Promise<ResolvedUriPrompt> {
	const state = await library.whenReady(opts.timeoutMs, opts.sleep);
	if (state === "destroyed") return { kind: "gone" };
	const parsed = parseQuickPromptUri(params, library.getPrompts());
	if (state !== "loaded" && parsed.kind === "unknown-prompt") {
		return { kind: "not-ready" };
	}
	return parsed;
}

/**
 * Real adapter: scans the configured folder via the Vault API, reads each
 * note with `cachedRead` and takes its frontmatter and body from that text
 * (I494), and emits a change on any create/modify/delete/rename within the
 * folder (plus metadata-cache changes, which now only trigger rescans).
 *
 * `folder` is read lazily so a settings change to the folder takes effect on
 * the next scan without re-instantiating the source.
 */
export class VaultQuickPromptSource implements QuickPromptSource {
	constructor(
		private plugin: AgentClientPlugin,
		private folder: () => string,
	) {}

	async load(): Promise<QuickPromptFileInput[]> {
		const folder = this.folder();
		const files = this.plugin.app.vault
			.getMarkdownFiles()
			.filter((file) => isQuickPromptFile(file.path, folder));
		const out: QuickPromptFileInput[] = [];
		for (const file of files) {
			let raw = "";
			try {
				raw = await this.plugin.app.vault.cachedRead(file);
			} catch (error) {
				getLogger().warn(
					`[QuickPrompts] failed to read ${file.path}`,
					error,
				);
				continue;
			}
			// Frontmatter from the note's text, not the metadata cache: at
			// startup the cache hasn't re-indexed notes changed while the vault
			// was closed (I494).
			const { frontmatter, body } = promptFrontmatter(raw, {
				info: getFrontMatterInfo,
				yaml: parseYaml,
			});
			out.push({
				path: file.path,
				basename: file.basename,
				frontmatter,
				body,
			});
		}
		return out;
	}

	onChange(cb: () => void): () => void {
		const inFolder = (path: string) => isQuickPromptFile(path, this.folder());
		const refs: EventRef[] = [];
		const vault = this.plugin.app.vault;

		const fileHandler = (file: unknown) => {
			if (file instanceof TFile && inFolder(file.path)) cb();
		};
		refs.push(vault.on("create", fileHandler));
		refs.push(vault.on("modify", fileHandler));
		refs.push(vault.on("delete", fileHandler));
		refs.push(
			vault.on("rename", (file, oldPath) => {
				if (
					file instanceof TFile &&
					(inFolder(file.path) || inFolder(oldPath))
				) {
					cb();
				}
			}),
		);
		// Frontmatter edits during the session land in the metadata cache as a
		// per-file "changed" event; reconcile so label/tags stay current even
		// when the body did not change. NOTE: "changed" does NOT fire on cold
		// start for files loaded from the persisted cache (obsidian.d.ts:
		// "changed" fires when a file is *indexed*; the Tasks plugin's Cache.ts
		// documents "Does not fire when starting up obsidian and only works for
		// changes"), so it cannot correct a startup filename-fallback entry on
		// its own — see the "resolved" handler below (QP-I27).
		const metadataCache = this.plugin.app.metadataCache;
		const metaRefs: EventRef[] = [];
		metaRefs.push(
			metadataCache.on("changed", (file) => {
				if (file instanceof TFile && inFolder(file.path)) cb();
			}),
		);
		// One-shot rescan on the first "resolved" (QP-I27). Since I494 the scan
		// reads frontmatter from each note's text, so this no longer corrects
		// anything the first scan missed; it stays as a cheap extra rescan.
		// After the first "resolved", the folder-scoped "changed" handler owns
		// live edits, so we do not rescan on every vault-wide "resolved".
		let reconciledOnResolved = false;
		metaRefs.push(
			metadataCache.on("resolved", () => {
				if (reconciledOnResolved) return;
				reconciledOnResolved = true;
				cb();
			}),
		);

		return () => {
			for (const ref of refs) vault.offref(ref);
			for (const ref of metaRefs) metadataCache.offref(ref);
		};
	}
}

/**
 * Writer port for creating quick-prompt notes. Decoupled from Obsidian so the
 * clobber-safe orchestration is unit-testable without a vault harness.
 * `VaultQuickPromptWriter` is the real adapter.
 */
export interface QuickPromptWriter {
	/** Existing basenames in the prompts folder (for collision disambiguation). */
	listBasenames(): string[];
	/**
	 * Create `folder/<basename>.md` with `body`, then set the typed frontmatter.
	 * MUST NOT overwrite an existing file (throws on a true collision). Returns
	 * the created vault path.
	 */
	create(
		basename: string,
		body: string,
		frontmatter: Record<string, unknown>,
	): Promise<string>;
	/**
	 * Set the display label (`label:` frontmatter) of an existing prompt
	 * note (slice 5 chip context menu → Rename). MUST NOT touch the filename
	 * (Obsidian owns file renames) — only the `label` field.
	 */
	setLabel(path: string, label: string): Promise<void>;
}

/**
 * Create a quick-prompt note, clobber-safe (No-silent-data-loss). Derives a
 * filesystem-safe basename from the label, disambiguates against existing notes
 * (never overwrites), builds the templated note, and writes via the port.
 * Returns the created path + basename.
 *
 * - (a) create-on-no-match passes only a `label` (placeholder body);
 * - (b) save-composer passes `label` + the captured `body`.
 */
export async function createQuickPrompt(
	writer: QuickPromptWriter,
	opts: { label: string; body?: string },
): Promise<{ path: string; basename: string; collided: boolean }> {
	const desired = deriveFilenameBase(opts.label);
	const basename = disambiguateFilename(desired, writer.listBasenames());
	const note = buildNewPromptNote(opts);
	const path = await writer.create(basename, note.body, note.frontmatter);
	// `collided` ⟺ the desired name was taken and we disambiguated (QP-I03/#3),
	// so the caller can explain the rename instead of a silent " 1" suffix.
	return { path, basename, collided: basename !== desired };
}

/**
 * Rename a quick prompt's display label (slice 5 chip context menu → Rename).
 * `normalizeRenameLabel` (pure) decides whether the submission is a real change;
 * on a change, writes ONLY the `label:` frontmatter through the writer port
 * (filename + id untouched — Obsidian owns file renames). A no-op
 * (empty / whitespace / unchanged) never touches the note (No-silent-data-loss).
 */
export async function renamePromptLabel(
	writer: QuickPromptWriter,
	prompt: Pick<QuickPrompt, "path" | "label">,
	raw: string,
): Promise<{ changed: boolean; label: string | null }> {
	const next = normalizeRenameLabel(raw, prompt.label);
	if (next == null) return { changed: false, label: null };
	await writer.setLabel(prompt.path, next);
	return { changed: true, label: next };
}

/**
 * Real writer adapter: creates the note via the Vault API and sets typed
 * frontmatter via the sanctioned `FileManager.processFrontMatter`
 * (https://docs.obsidian.md/Reference/TypeScript+API/FileManager/processFrontMatter).
 * `existing` supplies the current prompt basenames for disambiguation;
 * `Vault.create` additionally throws on a true path collision (belt-and-
 * suspenders against overwrite).
 */
export class VaultQuickPromptWriter implements QuickPromptWriter {
	constructor(
		private plugin: AgentClientPlugin,
		private folder: () => string,
		private existing: () => string[],
	) {}

	listBasenames(): string[] {
		return this.existing();
	}

	async create(
		basename: string,
		body: string,
		frontmatter: Record<string, unknown>,
	): Promise<string> {
		const folder = this.folder().replace(/\/+$/, "");
		await this.ensureFolder(folder);
		const path = normalizePath(
			folder.length > 0 ? `${folder}/${basename}.md` : `${basename}.md`,
		);
		const file = await this.plugin.app.vault.create(path, body);
		await this.plugin.app.fileManager.processFrontMatter(file, (fm) => {
			Object.assign(fm, frontmatter);
		});
		return file.path;
	}

	async setLabel(path: string, label: string): Promise<void> {
		const file = this.plugin.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			getLogger().warn(
				`[QuickPrompts] setLabel: not a prompt file: ${path}`,
			);
			return;
		}
		await this.plugin.app.fileManager.processFrontMatter(file, (fm) => {
			Object.assign(fm, { label });
		});
	}

	private async ensureFolder(folder: string): Promise<void> {
		if (folder.length === 0) return;
		if (!this.plugin.app.vault.getAbstractFileByPath(folder)) {
			try {
				await this.plugin.app.vault.createFolder(folder);
			} catch {
				// Folder created concurrently (race) — safe to ignore.
			}
		}
	}
}

