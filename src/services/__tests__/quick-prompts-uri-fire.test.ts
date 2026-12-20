/**
 * A URI fire end to end, through `runUriFire` (what the protocol handler in
 * plugin.ts calls with the real rate-limit state, prompts and chat view):
 * cut-short notices, the not-ready notice and its retry, and the repeat
 * notice for a refused link.
 * Spec: [[Agent Console Fresh-Session Handoff]] T01, T02 (displayed notice
 * text), T08; [[I340 The repeat-link notice claims a tab that never opened]];
 * [[I342 A link that arrives before the chat view is ready opens nothing
 * silently]].
 *
 * Red-first: written before `runUriFire` and `uriCutShortNotice` existed.
 */
import { describe, it, expect, vi } from "vitest";
import {
	buildQuickPrompt,
	runUriFire,
	uriCutShortNotice,
	type UriFireDeps,
} from "../quick-prompts-logic";
import { QuickPromptLibrary, type QuickPromptSource } from "../quick-prompts";
import type { UriRateLimitState } from "../../utils/quick-prompt-uri";
import type {
	NewTabPromptOpts,
	QuickPromptFileInput,
} from "../../types/quick-prompt";

const STRAY = (key: string) =>
	`This link has an unexpected part ("${key}"), so its text may be cut short by an & or # that wasn't encoded. Nothing was opened.`;
const STRAY_UNNAMED =
	"This link has an unexpected part, so its text may be cut short by an & or # that wasn't encoded. Nothing was opened.";
const HASH =
	"This link's text has a # that wasn't encoded, so part of it was cut off. Nothing was opened.";
const CRC =
	"This link's text doesn't match its check value, so part of it was lost or changed. Nothing was opened.";
const NOT_READY =
	"Agent Console wasn't ready, so the link opened nothing. Try the link again.";
const REPEAT = "That link was just used. Ignored the repeat.";
const TOO_FAST = "Links are opening too fast. Wait a moment and try again.";

describe("uriCutShortNotice (T01, T02 displayed text)", () => {
	it("uses the # wording for a fragment, not the key name", () => {
		expect(uriCutShortNotice("hash")).toBe(HASH);
	});

	it("names a stray key", () => {
		expect(uriCutShortNotice("stray-key", "B then C")).toBe(STRAY("B then C"));
	});

	it("cuts a long key to 40 code points without splitting an emoji", () => {
		const key = `${"x".repeat(39)}\u{1F642}tail that goes on`;
		expect(uriCutShortNotice("stray-key", key)).toBe(STRAY(`${"x".repeat(39)}\u{1F642}`));
	});

	it("strips a bidi override from the key", () => {
		expect(uriCutShortNotice("stray-key", "abc\u202Eevil")).toBe(STRAY("abcevil"));
	});

	it.each(["\u200B\u200B", "", "  "])("leaves out a key that is empty once cleaned (%j)", (key) => {
		expect(uriCutShortNotice("stray-key", key)).toBe(STRAY_UNNAMED);
	});

	it("uses the check-value wording for a crc failure", () => {
		expect(uriCutShortNotice("crc")).toBe(CRC);
	});
});

const PROMPT = buildQuickPrompt({
	path: "Quick Prompts/continue-handoff.md",
	basename: "continue-handoff",
	frontmatter: { "uri override": false },
	body: "Continue the work in the handoff below.\n\n{{selection}}",
});

/** A library whose scans the test settles by hand (I494). */
function controlledLibrary() {
	const loads: Array<{
		resolve: (files: QuickPromptFileInput[]) => void;
		reject: (err: unknown) => void;
	}> = [];
	const source: QuickPromptSource = {
		load: () =>
			new Promise<QuickPromptFileInput[]>((resolve, reject) => {
				loads.push({ resolve, reject });
			}),
		onChange: () => () => {},
	};
	const library = new QuickPromptLibrary(source);
	const file: QuickPromptFileInput = {
		path: PROMPT.path,
		basename: "continue-handoff",
		frontmatter: { "uri override": false },
		body: "Continue the work in the handoff below.\n\n{{selection}}",
	};
	return {
		library,
		init: () => void library.init(),
		load: () => loads[0].resolve([file]),
		fail: () => loads[0].reject(new Error("scan failed")),
	};
}

/** A sleep the test releases by hand; records each requested wait. */
function controlledSleep() {
	const calls: number[] = [];
	const pending: Array<() => void> = [];
	return {
		calls,
		sleep: (ms: number) => {
			calls.push(ms);
			return new Promise<void>((resolve) => pending.push(resolve));
		},
		release: () => pending.splice(0).forEach((r) => r()),
	};
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** A library that has already read the prompt, as in a running vault. */
function loadedLibrary(): QuickPromptLibrary {
	const c = controlledLibrary();
	c.init();
	c.load();
	return c.library;
}

/** The real deps plugin.ts passes, with a fake clock and chat view. */
function harness(
	opts: {
		strictKeys?: boolean;
		library?: QuickPromptLibrary;
		sleep?: (ms: number) => Promise<void>;
	} = {},
) {
	const library = opts.library ?? loadedLibrary();
	let state: UriRateLimitState = {};
	let clock = 1_000_000;
	let mounted: boolean | "throws" = true;
	let duringOpen: (() => void) | undefined;
	const notify = vi.fn<(message: string) => void>();
	const openPromptInNewTab = vi.fn<(text: string, o: NewTabPromptOpts) => void>();
	const logError = vi.fn<(message: string, err?: unknown) => void>();
	const openChatView = vi.fn(async () => {
		duringOpen?.();
		if (mounted === "throws") throw new Error("setViewState failed");
		return mounted ? { openPromptInNewTab } : null;
	});
	const deps: UriFireDeps = {
		rateLimit: {
			get: () => state,
			set: (s) => {
				state = s;
			},
		},
		now: () => clock,
		library,
		promptsWaitMs: 10_000,
		sleep: opts.sleep ?? (() => new Promise<void>(() => {})),
		strictKeys: opts.strictKeys ?? true,
		planContext: () => ({
			agents: [{ id: "test-claude", name: "Test Claude" }],
			defaultAgentId: "test-claude",
		}),
		openChatView,
		notify,
		logError,
	};
	return {
		fire: (params: Record<string, string>) => runUriFire(params, deps),
		advance: (ms: number) => {
			clock += ms;
		},
		setMounted: (m: boolean | "throws") => {
			mounted = m;
		},
		/** Run something while the fire waits for the chat view. */
		whileOpening: (fn: () => void) => {
			duringOpen = fn;
		},
		setState: (s: UriRateLimitState) => {
			state = s;
		},
		state: () => state,
		now: () => clock,
		notify,
		logError,
		openChatView,
		openPromptInNewTab,
	};
}

const LINK = {
	action: "agent-console",
	vault: "v",
	prompt: "continue-handoff",
};
/** "Fix A&B then C\nand ship #42 (today)", crc from Python's zlib.crc32. */
const TEXT = "Fix A&B then C\nand ship #42 (today)";
const TEXT_CRC = "23cf39ff";

describe("runUriFire (T08)", () => {
	it("a good crc link opens one staged tab with the handoff quoted", async () => {
		const h = harness();
		await h.fire({ ...LINK, crc: TEXT_CRC, selection: TEXT });
		expect(h.openPromptInNewTab).toHaveBeenCalledTimes(1);
		const [text, o] = h.openPromptInNewTab.mock.calls[0];
		expect(text).toContain("> Fix A&B then C\n> and ship #42 (today)");
		expect(o).toMatchObject({ send: false, foreground: true, suppressAutoContext: true });
		expect(h.notify).not.toHaveBeenCalled();
	});

	it("a stray-key link shows its notice, opens nothing, and moves the window", async () => {
		const h = harness();
		await h.fire({ ...LINK, selection: "Fix A", "B then C": "" });
		expect(h.notify).toHaveBeenCalledWith(STRAY("B then C"));
		expect(h.openChatView).not.toHaveBeenCalled();
		expect(h.openPromptInNewTab).not.toHaveBeenCalled();
		expect(h.state().lastAt).toBe(h.now());
	});

	it("a crc-mismatch link shows its notice, opens nothing, and moves the window", async () => {
		const h = harness();
		await h.fire({ ...LINK, crc: TEXT_CRC, selection: "Fix A" });
		expect(h.notify).toHaveBeenCalledWith(CRC);
		expect(h.openChatView).not.toHaveBeenCalled();
		expect(h.state().lastAt).toBe(h.now());
	});

	it("an unencoded # shows the # notice", async () => {
		const h = harness();
		await h.fire({ ...LINK, selection: "See issue ", hash: "42 then ship" });
		expect(h.notify).toHaveBeenCalledWith(HASH);
		expect(h.openChatView).not.toHaveBeenCalled();
	});

	it("with strict keys off, a stray key no longer blocks the link", async () => {
		const h = harness({ strictKeys: false });
		await h.fire({ ...LINK, selection: "Fix A", "B then C": "" });
		expect(h.openPromptInNewTab).toHaveBeenCalledTimes(1);
	});

	it("a chat view that never mounts shows the not-ready notice and opens no tab", async () => {
		const h = harness();
		h.setMounted(false);
		await h.fire({ ...LINK, crc: TEXT_CRC, selection: TEXT });
		expect(h.openChatView).toHaveBeenCalledTimes(1);
		expect(h.notify).toHaveBeenCalledWith(NOT_READY);
		expect(h.openPromptInNewTab).not.toHaveBeenCalled();
		expect(h.logError.mock.calls).toEqual([["[QuickPrompts] URI: chat view never mounted"]]);
	});

	it("retrying the same link 3 s after not-ready goes through, not as a repeat", async () => {
		const h = harness();
		const link = { ...LINK, crc: TEXT_CRC, selection: TEXT };
		h.setMounted(false);
		await h.fire(link);
		h.setMounted(true);
		h.notify.mockClear();
		h.advance(3_000);
		await h.fire(link);
		expect(h.notify).not.toHaveBeenCalledWith(REPEAT);
		expect(h.openPromptInNewTab).toHaveBeenCalledTimes(1);
	});

	it("a chat view that fails to open counts as not ready, and a retry works", async () => {
		const h = harness();
		const link = { ...LINK, crc: TEXT_CRC, selection: TEXT };
		h.setMounted("throws");
		await expect(h.fire(link)).resolves.toBeUndefined();
		expect(h.notify).toHaveBeenCalledWith(NOT_READY);
		expect(h.logError).toHaveBeenCalledTimes(1);
		expect(h.logError.mock.calls[0][0]).toBe("[QuickPrompts] URI: opening the chat view failed");
		expect(h.logError.mock.calls[0][1]).toEqual(new Error("setViewState failed"));
		h.setMounted(true);
		h.advance(3_000);
		await h.fire(link);
		expect(h.openPromptInNewTab).toHaveBeenCalledTimes(1);
	});

	it("not-ready leaves a newer fire's repeat key alone", async () => {
		const h = harness();
		h.setMounted(false);
		h.whileOpening(() => h.setState({ lastAt: h.now() + 2_500, lastKey: "newer" }));
		await h.fire({ ...LINK, crc: TEXT_CRC, selection: TEXT });
		expect(h.notify).toHaveBeenCalledWith(NOT_READY);
		expect(h.state()).toEqual({ lastAt: h.now() + 2_500, lastKey: "newer" });
	});

	it("a retry within 2 s of not-ready is still rate limited", async () => {
		const h = harness();
		const link = { ...LINK, crc: TEXT_CRC, selection: TEXT };
		h.setMounted(false);
		await h.fire(link);
		h.setMounted(true);
		h.advance(1_000);
		await h.fire(link);
		expect(h.notify).toHaveBeenLastCalledWith(TOO_FAST);
		expect(h.openPromptInNewTab).not.toHaveBeenCalled();
	});
});

describe("I340: the repeat notice doesn't claim a tab opened", () => {
	it.each([
		["unknown prompt", { ...LINK, prompt: "test-nope" }],
		["cut-short link", { ...LINK, selection: "Fix A", "B then C": "" }],
	])("a refused %s fired again within 10 s gets the plain repeat wording", async (_n, link) => {
		const h = harness();
		await h.fire(link);
		h.advance(3_000);
		await h.fire(link);
		expect(h.notify).toHaveBeenLastCalledWith(REPEAT);
		expect(h.openPromptInNewTab).not.toHaveBeenCalled();
	});
});

describe("I494 through runUriFire — a link that starts the vault", () => {
	const link = { ...LINK, crc: TEXT_CRC, selection: TEXT };

	it("waits for the first scan, then opens the staged tab", async () => {
		const c = controlledLibrary();
		const sl = controlledSleep();
		const h = harness({ library: c.library, sleep: sl.sleep });
		const fire = h.fire(link);
		await tick();
		c.init();
		await tick();
		c.load();
		await fire;
		expect(h.openPromptInNewTab).toHaveBeenCalledTimes(1);
		expect(h.notify).not.toHaveBeenCalled();
		expect(sl.calls).toEqual([10_000]);
	});

	it("a damaged link fails at once, without waiting for the scan", async () => {
		const c = controlledLibrary();
		const sl = controlledSleep();
		const h = harness({ library: c.library, sleep: sl.sleep });
		await h.fire({ ...LINK, crc: TEXT_CRC, selection: "Fix A" });
		expect(h.notify).toHaveBeenCalledWith(CRC);
		expect(sl.calls).toEqual([]);
		expect(h.openChatView).not.toHaveBeenCalled();
	});

	it("a scan that outlasts the wait says not-ready and frees the repeat key", async () => {
		const c = controlledLibrary();
		const sl = controlledSleep();
		const h = harness({ library: c.library, sleep: sl.sleep });
		const fire = h.fire(link);
		await tick();
		sl.release();
		await fire;
		expect(h.notify).toHaveBeenCalledWith(NOT_READY);
		expect(h.openChatView).not.toHaveBeenCalled();
		expect(h.state().lastKey).toBeUndefined();

		c.init();
		c.load();
		h.notify.mockClear();
		h.advance(3_000);
		await h.fire(link);
		expect(h.notify).not.toHaveBeenCalledWith(REPEAT);
		expect(h.openPromptInNewTab).toHaveBeenCalledTimes(1);
	});

	it("a failed first scan says not-ready, not an unknown prompt", async () => {
		const c = controlledLibrary();
		const h = harness({ library: c.library, sleep: controlledSleep().sleep });
		c.init();
		const fire = h.fire(link);
		await tick();
		c.fail();
		await fire;
		expect(h.notify).toHaveBeenCalledWith(NOT_READY);
		expect(h.openPromptInNewTab).not.toHaveBeenCalled();
	});

	it("the same link again during the wait is a repeat, and the first still opens", async () => {
		const c = controlledLibrary();
		const h = harness({ library: c.library, sleep: controlledSleep().sleep });
		const first = h.fire(link);
		await tick();
		h.advance(3_000);
		await h.fire(link);
		expect(h.notify).toHaveBeenCalledWith(REPEAT);
		c.init();
		c.load();
		await first;
		expect(h.openPromptInNewTab).toHaveBeenCalledTimes(1);
	});

	it("a repeat during the wait doesn't keep the key when the first times out", async () => {
		const c = controlledLibrary();
		const sl = controlledSleep();
		const h = harness({ library: c.library, sleep: sl.sleep });
		const first = h.fire(link);
		await tick();
		h.advance(3_000);
		await h.fire(link);
		sl.release();
		await first;
		expect(h.notify).toHaveBeenLastCalledWith(NOT_READY);
		expect(h.state().lastKey).toBeUndefined();
	});

	it("an unload during the wait opens nothing and shows nothing", async () => {
		const c = controlledLibrary();
		const h = harness({ library: c.library, sleep: controlledSleep().sleep });
		const fire = h.fire(link);
		await tick();
		c.library.destroy();
		await fire;
		expect(h.notify).not.toHaveBeenCalled();
		expect(h.openChatView).not.toHaveBeenCalled();
	});
});
