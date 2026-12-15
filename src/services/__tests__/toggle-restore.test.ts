/**
 * I400 — restore chat panels after a Settings plugin toggle.
 * The unload snapshot, the enable-time restore loop and the per-leaf pairing,
 * driven through injected fakes (plugin.ts has no unit harness).
 * See [[I400 Turning the plugin off and on in Settings loses chat panels]].
 */
import { describe, expect, it, vi } from "vitest";
import {
	OPEN_CHAT_PANELS_KEY,
	createToggleRestore,
	type ToggleRestoreDeps,
} from "../toggle-restore";
import type { PerLeafTabState } from "../../types/tab";

function leafState(leafId: string): PerLeafTabState {
	return {
		leafId,
		activeTabId: `${leafId}-t0`,
		tabs: [
			{ tabId: `${leafId}-t0`, agentId: "kiro-cli", label: "Tab", sessionId: `sess-${leafId}` },
		] as PerLeafTabState["tabs"],
	};
}

interface FakeLeaf {
	id: string;
	detach?: () => void;
	setViewState: ReturnType<
		typeof vi.fn<(state: { type: string; active: boolean }) => Promise<void>>
	>;
}

function harness(opts: {
	saved?: PerLeafTabState[];
	openLeafIds?: string[];
	restoreOn?: boolean;
	stored?: unknown;
	createLeaf?: (index: number) => FakeLeaf | null;
} = {}) {
	const storage = new Map<string, unknown>();
	if (opts.stored !== undefined) storage.set(OPEN_CHAT_PANELS_KEY, opts.stored);
	let openLeafIds = opts.openLeafIds ?? [];
	let saved = opts.saved ?? [];
	const created: FakeLeaf[] = [];
	const pruned: string[] = [];
	const logs: unknown[] = [];
	let n = 0;
	const deps: ToggleRestoreDeps = {
		viewType: "agent-console-chat-view",
		loadLocalStorage: (k) => storage.get(k) ?? null,
		saveLocalStorage: (k, v) => {
			storage.set(k, v);
		},
		openChatLeafIds: () => openLeafIds,
		savedLeafStates: () => saved,
		restoreEnabled: () => opts.restoreOn ?? true,
		whenLayoutReady: (cb) => cb(),
		createLeaf: (index) => {
			const leaf = opts.createLeaf
				? opts.createLeaf(index)
				: ({ id: `new${n++}`, setViewState: vi.fn(async () => {}) } as FakeLeaf);
			if (leaf) created.push(leaf);
			return leaf ? { detach: () => {}, ...leaf } : null;
		},
		pruneSavedLeaf: (leafId) => {
			pruned.push(leafId);
			saved = saved.filter((s) => s.leafId !== leafId);
		},
		log: (...a) => logs.push(a),
		now: () => 1000,
	};
	const tr = createToggleRestore(deps);
	return {
		tr,
		storage,
		created,
		pruned,
		logs,
		setOpen: (ids: string[]) => {
			openLeafIds = ids;
		},
		record: () => storage.get(OPEN_CHAT_PANELS_KEY) as { leafIds: string[]; retryLeafIds: string[] },
	};
}

describe("snapshot at unload", () => {
	it("writes the open chat leaf ids in order", () => {
		const h = harness({ openLeafIds: ["a", "b"] });
		h.tr.snapshot();
		expect(h.record()).toMatchObject({ leafIds: ["a", "b"], retryLeafIds: [], savedAt: 1000 });
	});
	it("does not carry the previous snapshot's open ids", () => {
		const h = harness({ openLeafIds: ["a"], stored: { leafIds: ["a", "b"], retryLeafIds: [] } });
		h.tr.snapshot();
		expect(h.record().leafIds).toEqual(["a"]);
	});
	it("never throws out of unload when storage fails", () => {
		const h = harness({ openLeafIds: ["a"] });
		const tr = createToggleRestore({
			...({} as ToggleRestoreDeps),
			loadLocalStorage: () => null,
			saveLocalStorage: () => {
				throw new Error("quota");
			},
			openChatLeafIds: () => ["a"],
			log: () => {},
			now: () => 0,
		} as ToggleRestoreDeps);
		expect(() => tr.snapshot()).not.toThrow();
		expect(h).toBeTruthy();
	});
});

describe("restore on user enable", () => {
	it("opens one leaf per saved panel, in order, each inactive", async () => {
		const h = harness({
			saved: [leafState("a"), leafState("b")],
			stored: { leafIds: ["a", "b"], retryLeafIds: [] },
		});
		await h.tr.restore();
		expect(h.created.map((l) => l.id)).toEqual(["new0", "new1"]);
		for (const l of h.created) {
			expect(l.setViewState).toHaveBeenCalledTimes(1);
			expect(l.setViewState.mock.calls[0][0]).toEqual({
				type: "agent-console-chat-view",
				active: false,
			});
		}
	});

	it("pairs each new leaf with its own entry, regardless of mount order", async () => {
		const h = harness({
			saved: [leafState("a"), leafState("b")],
			stored: { leafIds: ["a", "b"], retryLeafIds: [] },
		});
		await h.tr.restore();
		// Mount in reverse order after both setViewState calls resolved.
		expect(h.tr.takePendingRestore("new1")?.leafId).toBe("b");
		expect(h.tr.takePendingRestore("new0")?.leafId).toBe("a");
		expect(h.pruned).toEqual(["b", "a"]);
		// Taken once only.
		expect(h.tr.takePendingRestore("new0")).toBeNull();
	});

	it("a leaf opened some other way gets nothing from the pending map", async () => {
		const h = harness({ saved: [leafState("a")], stored: { leafIds: ["a"], retryLeafIds: [] } });
		await h.tr.restore();
		expect(h.tr.takePendingRestore("ribbon-leaf")).toBeNull();
	});

	it("does nothing when Restore tabs on startup is off", async () => {
		const h = harness({
			restoreOn: false,
			saved: [leafState("a")],
			stored: { leafIds: ["a"], retryLeafIds: [] },
		});
		await h.tr.restore();
		expect(h.created).toEqual([]);
	});

	it("does nothing when nothing is planned", async () => {
		const h = harness({ saved: [], stored: { leafIds: ["a"], retryLeafIds: [] } });
		await h.tr.restore();
		expect(h.created).toEqual([]);
	});

	it("marks planned ids for retry, then clears each once its leaf is set up", async () => {
		const h = harness({
			saved: [leafState("a"), leafState("b")],
			stored: { leafIds: ["a", "b"], retryLeafIds: [] },
		});
		await h.tr.restore();
		expect(h.record()).toMatchObject({ leafIds: [], retryLeafIds: [] });
	});

	it("stops on a null leaf without throwing and keeps the rest for retry", async () => {
		const h = harness({
			saved: [leafState("a"), leafState("b")],
			stored: { leafIds: ["a", "b"], retryLeafIds: [] },
			createLeaf: (i) =>
				i === 0 ? ({ id: "new0", setViewState: vi.fn(async () => {}) } as FakeLeaf) : null,
		});
		await expect(h.tr.restore()).resolves.toBeUndefined();
		expect(h.created.map((l) => l.id)).toEqual(["new0"]);
		expect(h.record().retryLeafIds).toEqual(["b"]);
	});

	it("keeps an entry for retry when its setViewState throws", async () => {
		const h = harness({
			saved: [leafState("a"), leafState("b")],
			stored: { leafIds: ["a", "b"], retryLeafIds: [] },
			createLeaf: (i) => ({
				id: `new${i}`,
				setViewState: vi.fn(async () => {
					if (i === 1) throw new Error("boom");
				}),
			}),
		});
		await h.tr.restore();
		expect(h.record().retryLeafIds).toEqual(["b"]);
		expect(h.logs.length).toBeGreaterThan(0);
	});

	it("closes the empty leaf and drops its pending entry when setViewState throws", async () => {
		const detach = vi.fn();
		const h = harness({
			saved: [leafState("a")],
			stored: { leafIds: ["a"], retryLeafIds: [] },
			createLeaf: () => ({
				id: "new0",
				detach,
				setViewState: vi.fn(async () => {
					throw new Error("boom");
				}),
			}),
		});
		await h.tr.restore();
		expect(detach).toHaveBeenCalledTimes(1);
		expect(h.tr.takePendingRestore("new0")).toBeNull();
		expect(h.record().retryLeafIds).toEqual(["a"]);
	});

	it("aborts mid-restore when the plugin unloads: no new leaf, retry ids kept, snapshot not overwritten", async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const h = harness({
			saved: [leafState("a"), leafState("b")],
			stored: { leafIds: ["a", "b"], retryLeafIds: [] },
			createLeaf: (i) => ({
				id: `new${i}`,
				setViewState: vi.fn(async () => {
					if (i === 0) await gate;
				}),
			}),
		});
		const run = h.tr.restore();
		await vi.waitFor(() => expect(h.created).toHaveLength(1));
		// Unload while the first leaf is still opening.
		h.setOpen(["new0"]);
		h.tr.snapshot();
		release();
		await run;
		expect(h.created.map((l) => l.id)).toEqual(["new0"]);
		expect(h.record()).toMatchObject({ leafIds: ["new0"], retryLeafIds: ["a", "b"] });
	});

	it("a disable right after restore does not plan the restored entry again", async () => {
		const h = harness({ saved: [leafState("a")], stored: { leafIds: ["a"], retryLeafIds: [] } });
		await h.tr.restore();
		// Prune of "a" has not landed yet (no mount); user disables.
		h.setOpen(["new0"]);
		h.tr.snapshot();
		expect(h.record()).toMatchObject({ leafIds: ["new0"], retryLeafIds: [] });
	});

	it("retries a panel left over from a partial restore on the next toggle", async () => {
		const first = harness({
			saved: [leafState("a"), leafState("b")],
			stored: { leafIds: ["a", "b"], retryLeafIds: [] },
			createLeaf: (i) =>
				i === 0 ? ({ id: "new0", setViewState: vi.fn(async () => {}) } as FakeLeaf) : null,
		});
		await first.tr.restore();
		first.tr.takePendingRestore("new0");
		// User disables: the restored panel is open, "b" still waits.
		first.setOpen(["new0"]);
		first.tr.snapshot();
		expect(first.record()).toMatchObject({ leafIds: ["new0"], retryLeafIds: ["b"] });
	});

	it("aborts before the first leaf when the plugin unloads during the layout wait", async () => {
		let ready!: () => void;
		const h = harness({ saved: [leafState("a")], stored: { leafIds: ["a"], retryLeafIds: [] } });
		const tr = createToggleRestore({
			viewType: "agent-console-chat-view",
			loadLocalStorage: (k) => h.storage.get(k) ?? null,
			saveLocalStorage: (k, v) => void h.storage.set(k, v),
			openChatLeafIds: () => [],
			savedLeafStates: () => [leafState("a")],
			restoreEnabled: () => true,
			whenLayoutReady: (cb) => (ready = cb),
			createLeaf: () => {
				throw new Error("must not create a leaf");
			},
			pruneSavedLeaf: () => {},
			log: () => {},
			now: () => 0,
		});
		const run = tr.restore();
		tr.snapshot();
		ready();
		await run;
		expect(h.record()).toMatchObject({ leafIds: [], retryLeafIds: ["a"] });
	});

	it("keeps a leaf whose view already took its entry when setViewState then throws", async () => {
		const detach = vi.fn();
		let tr!: ReturnType<typeof createToggleRestore>;
		const h = harness({
			saved: [leafState("a")],
			stored: { leafIds: ["a"], retryLeafIds: [] },
			createLeaf: () => ({
				id: "new0",
				detach,
				setViewState: vi.fn(async () => {
					tr.takePendingRestore("new0"); // ChatView mounted and took it
					throw new Error("late failure");
				}),
			}),
		});
		tr = h.tr;
		await h.tr.restore();
		expect(detach).not.toHaveBeenCalled();
	});

	it("user symptom: two open panels survive a Settings disable and enable", async () => {
		// Old instance: two chat panels with tabs are open; the user disables.
		const storage = new Map<string, unknown>();
		const saved = [leafState("left"), leafState("right")];
		const base = (open: () => string[], createLeaf: ToggleRestoreDeps["createLeaf"]): ToggleRestoreDeps => ({
			viewType: "agent-console-chat-view",
			loadLocalStorage: (k) => storage.get(k) ?? null,
			saveLocalStorage: (k, v) => void storage.set(k, v),
			openChatLeafIds: open,
			savedLeafStates: () => saved,
			restoreEnabled: () => true,
			whenLayoutReady: (cb) => cb(),
			createLeaf,
			pruneSavedLeaf: () => {},
			log: () => {},
			now: () => 0,
		});
		const oldInstance = createToggleRestore(base(() => ["left", "right"], () => null));
		oldInstance.snapshot(); // registered callback, before Obsidian detaches the leaves

		// New instance after enable: no chat leaves exist; Obsidian calls onUserEnable.
		const mounted: string[] = [];
		const newInstance = createToggleRestore(
			base(
				() => [],
				(i) => ({ id: `fresh${i}`, setViewState: async () => {}, detach: () => {} }),
			),
		);
		await newInstance.restore();
		// Each new panel mounts and takes its own saved tabs (mount order reversed).
		for (const id of ["fresh1", "fresh0"]) {
			mounted.push(`${id}<-${newInstance.takePendingRestore(id)?.leafId}`);
		}
		expect(mounted).toEqual(["fresh1<-right", "fresh0<-left"]);
	});

	it("clear() drops pending entries", async () => {
		const h = harness({ saved: [leafState("a")], stored: { leafIds: ["a"], retryLeafIds: [] } });
		await h.tr.restore();
		h.tr.clear();
		expect(h.tr.takePendingRestore("new0")).toBeNull();
	});
});
