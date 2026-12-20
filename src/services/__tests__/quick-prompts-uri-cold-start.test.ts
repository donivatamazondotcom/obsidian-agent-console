/**
 * I494: an `obsidian://agent-console?prompt=…` link sent to a vault that isn't
 * open opens the vault but no tab. Obsidian dispatches the pending link once,
 * right after `loadLayout`, while the quick-prompt library's first scan (an
 * `onLayoutReady` callback) is still reading files, so the parse saw an empty
 * library and said "No quick prompt has the id …".
 *
 * Spec: [[I494 spec – links that start a vault wait for the quick prompts]].
 * The tests enter at `resolveUriPrompt`, the wait `runUriFire` calls; the whole
 * fire is in quick-prompts-uri-fire.test.ts.
 */
import { describe, it, expect } from "vitest";
import {
	QuickPromptLibrary,
	VaultQuickPromptSource,
	resolveUriPrompt,
	type QuickPromptSource,
} from "../quick-prompts";
import {
	buildQuickPrompt,
	planUriFire,
	promptFrontmatter,
	type FrontmatterParse,
} from "../quick-prompts-logic";
import {
	checkUriRateLimit,
	releaseUriRepeatKey,
	uriFireKey,
} from "../../utils/quick-prompt-uri";
import type { QuickPromptFileInput } from "../../types/quick-prompt";
import { TFile } from "obsidian";

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function promptFile(
	basename: string,
	frontmatter: Record<string, unknown> | null = null,
): QuickPromptFileInput {
	return {
		path: `Quick Prompts/${basename}.md`,
		basename,
		frontmatter,
		body: "Continue the work.\n\n{{selection}}",
	};
}

/** A source whose loads the test resolves by hand, one deferred per call. */
function makeControlledSource() {
	const loads: Array<ReturnType<typeof deferred<QuickPromptFileInput[]>>> = [];
	let changeCb: (() => void) | null = null;
	const source: QuickPromptSource = {
		load: () => {
			const d = deferred<QuickPromptFileInput[]>();
			loads.push(d);
			return d.promise;
		},
		onChange: (cb) => {
			changeCb = cb;
			return () => {
				changeCb = null;
			};
		},
	};
	return { source, loads, emitChange: () => changeCb?.() };
}

/** A sleep the test controls; records each requested duration. */
function makeSleep() {
	const calls: number[] = [];
	const pending: Array<() => void> = [];
	const sleep = (ms: number) => {
		calls.push(ms);
		return new Promise<void>((resolve) => pending.push(resolve));
	};
	return { sleep, calls, fire: () => pending.splice(0).forEach((r) => r()) };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

const LINK = {
	action: "agent-console",
	vault: "doniverse",
	prompt: "continue-handoff",
	selection: "Pick up the I494 work.",
};

describe("I494 resolveUriPrompt — a link that starts the vault", () => {
	it("T1: waits for the first scan instead of reporting an unknown prompt", async () => {
		const src = makeControlledSource();
		const lib = new QuickPromptLibrary(src.source);
		const sleep = makeSleep();
		void lib.init();

		const result = resolveUriPrompt(LINK, lib, {
			timeoutMs: 10_000,
			sleep: sleep.sleep,
		});
		await flush();
		src.loads[0].resolve([promptFile("Continue handoff")]);

		const r = await result;
		expect(r.kind).toBe("ok");
		if (r.kind === "ok") expect(r.prompt.id).toBe("continue-handoff");
	});

	it("T1b: a link dispatched before init() has been called still waits", async () => {
		const src = makeControlledSource();
		const lib = new QuickPromptLibrary(src.source);
		const sleep = makeSleep();

		const result = resolveUriPrompt(LINK, lib, {
			timeoutMs: 10_000,
			sleep: sleep.sleep,
		});
		await flush();
		void lib.init();
		await flush();
		src.loads[0].resolve([promptFile("Continue handoff")]);

		expect((await result).kind).toBe("ok");
	});

	it("T2: an open vault parses at once and never sleeps", async () => {
		const src = makeControlledSource();
		const lib = new QuickPromptLibrary(src.source);
		const init = lib.init();
		src.loads[0].resolve([promptFile("Continue handoff")]);
		await init;

		const sleep = makeSleep();
		const r = await resolveUriPrompt(LINK, lib, {
			timeoutMs: 10_000,
			sleep: sleep.sleep,
		});
		expect(r.kind).toBe("ok");
		expect(sleep.calls).toEqual([]);
	});

	it("T3: a prompt that really doesn't exist still gets unknown-prompt after the scan", async () => {
		const src = makeControlledSource();
		const lib = new QuickPromptLibrary(src.source);
		void lib.init();
		const result = resolveUriPrompt(LINK, lib, {
			timeoutMs: 10_000,
			sleep: makeSleep().sleep,
		});
		await flush();
		src.loads[0].resolve([promptFile("Summarize this note")]);

		expect(await result).toEqual({
			kind: "unknown-prompt",
			promptId: "continue-handoff",
		});
	});

	it("T4: a failed load says not-ready, and a later good scan restores unknown-prompt", async () => {
		const src = makeControlledSource();
		const lib = new QuickPromptLibrary(src.source);
		void lib.init();
		const result = resolveUriPrompt(LINK, lib, {
			timeoutMs: 10_000,
			sleep: makeSleep().sleep,
		});
		await flush();
		src.loads[0].reject(new Error("folder unreadable"));
		expect(await result).toEqual({ kind: "not-ready" });

		const rescan = lib.rescan();
		src.loads[1].resolve([promptFile("Summarize this note")]);
		await rescan;
		expect(
			await resolveUriPrompt(LINK, lib, {
				timeoutMs: 10_000,
				sleep: makeSleep().sleep,
			}),
		).toEqual({ kind: "unknown-prompt", promptId: "continue-handoff" });
	});

	it("T5: a scan that outlasts the wait says not-ready; the scan still lands later", async () => {
		const src = makeControlledSource();
		const lib = new QuickPromptLibrary(src.source);
		void lib.init();
		const sleep = makeSleep();
		const result = resolveUriPrompt(LINK, lib, {
			timeoutMs: 10_000,
			sleep: sleep.sleep,
		});
		await flush();
		expect(sleep.calls).toEqual([10_000]);
		sleep.fire();
		expect(await result).toEqual({ kind: "not-ready" });

		src.loads[0].resolve([promptFile("Continue handoff")]);
		await flush();
		expect(lib.getPrompts().map((p) => p.id)).toEqual(["continue-handoff"]);
	});

	it("T6: a stale first scan doesn't end the wait; the newer scan that assigns does", async () => {
		const src = makeControlledSource();
		const lib = new QuickPromptLibrary(src.source);
		void lib.init();
		let settled = false;
		const result = resolveUriPrompt(LINK, lib, {
			timeoutMs: 10_000,
			sleep: makeSleep().sleep,
		}).then((r) => {
			settled = true;
			return r;
		});
		await flush();
		src.emitChange(); // a second refresh starts while the first is pending
		await flush();
		src.loads[0].resolve([]); // stale: discarded by refreshSeq
		await flush();
		expect(settled).toBe(false);

		src.loads[1].resolve([promptFile("Continue handoff")]);
		expect((await result).kind).toBe("ok");
	});

	it("T6b: a superseded load that throws doesn't end the wait", async () => {
		const src = makeControlledSource();
		const lib = new QuickPromptLibrary(src.source);
		void lib.init();
		let settled = false;
		const result = resolveUriPrompt(LINK, lib, {
			timeoutMs: 10_000,
			sleep: makeSleep().sleep,
		}).then((r) => {
			settled = true;
			return r;
		});
		await flush();
		src.emitChange();
		await flush();
		src.loads[0].reject(new Error("stale failure"));
		await flush();
		expect(settled).toBe(false);

		src.loads[1].resolve([promptFile("Continue handoff")]);
		expect((await result).kind).toBe("ok");
	});

	it("T8: destroy() during the wait gives gone", async () => {
		const src = makeControlledSource();
		const lib = new QuickPromptLibrary(src.source);
		void lib.init();
		const result = resolveUriPrompt(LINK, lib, {
			timeoutMs: 10_000,
			sleep: makeSleep().sleep,
		});
		await flush();
		lib.destroy();
		expect(await result).toEqual({ kind: "gone" });
	});
});

describe("I494 T9 releaseUriRepeatKey — a link that opened nothing can be resent", () => {
	const key = uriFireKey(LINK);

	it("clears this fire's key and keeps its time", () => {
		const gate = checkUriRateLimit({}, key, 1_000);
		expect(gate.ok).toBe(true);
		if (!gate.ok) return;
		const released = releaseUriRepeatKey(gate.state, key);
		expect(released).toEqual({ lastAt: 1_000 });

		// Same link 1 s later: still inside the 2 s flood limit.
		expect(checkUriRateLimit(released, key, 2_000).ok).toBe(false);
		// Same link 3 s later: goes through (it was "duplicate" before release).
		expect(checkUriRateLimit(gate.state, key, 4_000)).toEqual({
			ok: false,
			reason: "duplicate",
		});
		expect(checkUriRateLimit(released, key, 4_000).ok).toBe(true);
	});

	it("leaves a newer fire's key alone", () => {
		const newer = { lastAt: 5_000, lastKey: "other-link" };
		expect(releaseUriRepeatKey(newer, key)).toBe(newer);
	});
});

describe("I494 T7 promptFrontmatter — frontmatter comes from the note's text", () => {
	// Injected parse functions stand in for Obsidian's getFrontMatterInfo and
	// parseYaml (architecture boundary); the fence rule mirrors Obsidian's.
	const info: FrontmatterParse["info"] = (raw) => {
		const m = /^---\r?\n([\s\S]*?)(?:^|\r?\n)---(?:\r?\n|$)/m.exec(raw);
		if (!raw.startsWith("---") || !m || m.index !== 0) {
			return { exists: false, frontmatter: "", contentStart: 0 };
		}
		return { exists: true, frontmatter: m[1], contentStart: m[0].length };
	};
	const yaml = (map: Record<string, unknown> | unknown[]) => () => map;
	const raw =
		"---\nuri override: false\n---\nContinue the work.\n\n{{selection}}";

	it("reads frontmatter from the text", () => {
		const r = promptFrontmatter(raw, {
			info,
			yaml: yaml({ "uri override": false }),
		});
		expect(r.frontmatter).toEqual({ "uri override": false });
		expect(r.body).toBe("Continue the work.\n\n{{selection}}");
	});

	it("gives null for no block, a parser that throws, or an array", () => {
		expect(
			promptFrontmatter("Just a prompt", { info, yaml: yaml({ a: 1 }) }),
		).toEqual({ frontmatter: null, body: "Just a prompt" });
		expect(
			promptFrontmatter(raw, {
				info,
				yaml: () => {
					throw new Error("bad yaml");
				},
			}).frontmatter,
		).toBeNull();
		expect(
			promptFrontmatter(raw, { info, yaml: yaml(["a", "b"]) }).frontmatter,
		).toBeNull();
	});

	it("an empty block gives no frontmatter and the prompt as body", () => {
		expect(
			promptFrontmatter("---\n---\nPrompt", { info, yaml: () => null }),
		).toEqual({ frontmatter: null, body: "Prompt" });
	});

	it("uri override: false from the text keeps a cold link from picking agent and mode", () => {
		const { frontmatter, body } = promptFrontmatter(raw, {
			info,
			yaml: yaml({ "uri override": false }),
		});
		const prompt = buildQuickPrompt({
			path: "Quick Prompts/Continue handoff.md",
			basename: "Continue handoff",
			frontmatter,
			body,
		});
		const plan = planUriFire(
			prompt,
			{ selection: "x", agent: "codex", mode: "plan" },
			{
				agents: [
					{ id: "kiro", name: "Kiro" },
					{ id: "codex", name: "Codex" },
				],
				defaultAgentId: "kiro",
			},
		);
		expect(plan.kind).toBe("new-tab");
		if (plan.kind === "new-tab") {
			expect(plan.agentId).toBe("kiro");
			expect(plan.modeId).toBeUndefined();
		}
	});

	it("a note whose block was removed stages a bare link instead of sending", () => {
		const { frontmatter, body } = promptFrontmatter("Send this now.", {
			info,
			yaml: yaml({ "uri send": true }),
		});
		const prompt = buildQuickPrompt({
			path: "Quick Prompts/Ship it.md",
			basename: "Ship it",
			frontmatter,
			body,
		});
		const plan = planUriFire(prompt, {}, {
			agents: [{ id: "kiro", name: "Kiro" }],
			defaultAgentId: "kiro",
		});
		expect(plan.kind).toBe("new-tab");
		if (plan.kind === "new-tab") expect(plan.send).toBe(false);
	});
});

describe("I494 T7b VaultQuickPromptSource.load — ignores a stale metadata cache", () => {
	it("takes frontmatter and body from the file text", async () => {
		const file = Object.assign(new TFile(), {
			path: "Quick Prompts/Continue handoff.md",
			basename: "Continue handoff",
			extension: "md",
		});
		const plugin = {
			app: {
				vault: {
					getMarkdownFiles: () => [file],
					cachedRead: async () =>
						"---\nuri override: false\nagent: kiro\n---\nContinue the work.\n",
				},
				metadataCache: {
					getFileCache: () => ({ frontmatter: { "uri send": true } }),
				},
			},
		};
		const source = new VaultQuickPromptSource(
			plugin as never,
			() => "Quick Prompts",
		);
		const [input] = await source.load();
		expect(input.frontmatter?.["uri override"]).toBe(false);
		expect(input.frontmatter?.["agent"]).toBe("kiro");
		expect(input.frontmatter?.["uri send"]).toBeUndefined();
		expect(input.body).toBe("Continue the work.\n");
	});
});
