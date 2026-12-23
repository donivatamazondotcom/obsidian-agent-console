/**
 * Tests for the screenshot orchestrator (layer 3).
 *
 * The orchestrator iterates manifest entries, drives UI state via Cdp,
 * captures screenshots, crops/encodes via sharp, and writes .webp output.
 * All external deps are injected for testability.
 *
 * Test contract: tools/screenshots/lib/__tests__/orchestrator.test.ts.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Mock } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// The orchestrator's internal `sleep()` awaits `node:timers/promises` (I181 —
// a bare global `setTimeout` is flagged by the Obsidian store's repo-wide scan).
// Vitest's fake timers patch only the GLOBAL timer functions, never the
// `node:timers*` module bindings, so re-express the promisified timer on top of
// the global one here. Without this the fake-timer-driven poll-loop test below
// ("awaitText never appears") waits on real time and trips the 5s test timeout.
// Same builtin-mocking pattern as cdp.test.ts's `node:child_process` mock.
vi.mock("node:timers/promises", () => {
	const delay = (ms: number): Promise<void> =>
		new Promise((resolve) => {
			setTimeout(resolve, ms);
		});
	return { setTimeout: delay, default: { setTimeout: delay } };
});

import type { ManifestEntry } from "../manifest";
import {
	captureEntry,
	selectEntries,
	whatsNewCaptureVersions,
	captureAll,
	legacySkipReason,
	clampPadding,
	CAPTURE_VIEWPORT,
	FORCED_TAB_STATES_READ,
	type OrchestratorDeps,
} from "../orchestrator";
import { scaleRectByDevicePixelRatio } from "../crop";

// --- Helpers ---

function makeFixtureRoot(): string {
	const root = mkdtempSync(path.join(tmpdir(), "orch-test-"));
	mkdirSync(path.join(root, "studio"), { recursive: true });
	mkdirSync(path.join(root, "prompts"), { recursive: true });
	return root;
}

function makeEntry(overrides: Partial<ManifestEntry> = {}): ManifestEntry {
	return {
		name: "test-shot",
		width: 800,
		height: 600,
		crop: { x: 0, y: 0, width: 1600, height: 1200 },
		...overrides,
	};
}

function makeMockCdp() {
	const cdp = {
		isolated: false,
		evaluate: vi.fn().mockResolvedValue(undefined),
		executeCommand: vi.fn().mockResolvedValue(undefined),
		clickElement: vi.fn().mockResolvedValue(undefined),
		waitForElement: vi.fn().mockResolvedValue(undefined),
		hoverElement: vi.fn().mockResolvedValue(undefined),
		clickWithCoords: vi.fn().mockResolvedValue(undefined),
		contextMenuWithCoords: vi.fn().mockResolvedValue(undefined),
		focusWindow: vi.fn().mockResolvedValue(undefined),
		openNativeSelect: vi.fn().mockResolvedValue(undefined),
		getWindowBounds: vi.fn().mockResolvedValue({
			x: 100,
			y: 50,
			width: 800,
			height: 600,
			scaleFactor: 2,
		}),
		setWindowBounds: vi.fn().mockResolvedValue(undefined),
		setWindowAlwaysOnTop: vi.fn().mockResolvedValue(undefined),
		getWorkArea: vi.fn().mockResolvedValue({
			x: 0,
			y: 30,
			width: 3200,
			height: 1770,
			scaleFactor: 2,
		}),
		screenCaptureRegion: vi.fn().mockResolvedValue(undefined),
		captureSettingsWindow: vi.fn().mockResolvedValue(undefined),
		openSettingsHidden: vi.fn().mockResolvedValue(undefined),
		screenshot: vi.fn().mockResolvedValue(undefined),
		setMobileEmulation: vi.fn().mockResolvedValue(undefined),
		getElementBounds: vi
			.fn()
			.mockResolvedValue({ x: 0, y: 0, width: 100, height: 100 }),
		clearViewport: vi.fn().mockResolvedValue(undefined),
		setViewport: vi.fn().mockResolvedValue(undefined),
		// The legacy driver runs settings DOM work on the main page, where
		// activeDocument follows the settings window.
		evaluateInSettings: vi.fn(),
	};
	cdp.evaluateInSettings.mockImplementation((e: string, o?: unknown) =>
		o === undefined ? cdp.evaluate(e) : cdp.evaluate(e, o),
	);
	return cdp;
}

function makeMockSharp() {
	const instance = {
		extract: vi.fn().mockReturnThis(),
		resize: vi.fn().mockReturnThis(),
		extend: vi.fn().mockReturnThis(),
		raw: vi.fn().mockReturnThis(),
		png: vi.fn().mockReturnThis(),
		webp: vi.fn().mockReturnThis(),
		toFile: vi.fn().mockResolvedValue(undefined),
		metadata: vi.fn().mockResolvedValue({ width: 1400, height: 760 }),
		toBuffer: vi
			.fn()
			.mockImplementation((opts?: { resolveWithObject?: boolean }) =>
				opts?.resolveWithObject
					? Promise.resolve({
							data: Buffer.from([20, 20, 20]),
							info: { width: 1, height: 1, channels: 3 },
						})
					: Promise.resolve(Buffer.from("rawpng")),
			),
	};
	return vi.fn().mockReturnValue(instance);
}

function makeDeps(overrides: Partial<OrchestratorDeps> = {}): OrchestratorDeps {
	return {
		cdp: makeMockCdp() as unknown as OrchestratorDeps["cdp"],
		sharp: makeMockSharp() as unknown as OrchestratorDeps["sharp"],
		repoRoot: "/fake/repo",
		fixtureRoot: "/fake/fixtures",
		tmpDir: "/fake/tmp",
		readFile: vi.fn().mockReturnValue("prompt content"),
		devicePixelRatio: 2,
		// Healthy by default: 256 distinct RGB colors (R sweeps 0..255), well
		// above the global floor — so existing tests pass once the guard wires
		// in. The content-guard reproduce-first tests override this per case.
		loadRaw: vi.fn().mockResolvedValue({
			data: Buffer.from(
				Array.from({ length: 256 * 4 }, (_, k) =>
					k % 4 === 0 ? Math.floor(k / 4) : k % 4 === 3 ? 255 : 0,
				),
			),
			channels: 4,
		}),
		unlink: vi.fn(),
		encodeGif: vi.fn().mockResolvedValue({ frameCount: 1, bytes: 1000 }),
		...overrides,
	};
}

// --- Tests ---

describe("captureEntry", () => {
	it("captures a minimal entry (no initialState, no prompt)", async () => {
		const deps = makeDeps();
		const entry = makeEntry();

		await captureEntry(entry, deps);

		// Should call screenshot
		expect(deps.cdp.screenshot).toHaveBeenCalledTimes(1);
		// Should call sharp pipeline: extract → resize → webp → toFile
		expect(deps.sharp).toHaveBeenCalledTimes(1);
		const sharpInstance = (
			deps.sharp as unknown as ReturnType<typeof vi.fn>
		).mock.results[0].value;
		// Crop is scaled by DPR (2): floor(0*2)=0, ceil((0+1600)*2)-0=3200, etc.
		expect(sharpInstance.extract).toHaveBeenCalledWith({
			left: 0,
			top: 0,
			width: 3200,
			height: 2400,
		});
		expect(sharpInstance.resize).toHaveBeenCalledWith(
			entry.width,
			entry.height,
		);
		expect(sharpInstance.webp).toHaveBeenCalled();
		expect(sharpInstance.toFile).toHaveBeenCalledWith(
			path.join(
				"/fake/repo",
				"docs",
				"public",
				"images",
				"test-shot.webp",
			),
		);
	});

	it("forces an awaited quick-prompt rescan when initialState.rescanQuickPrompts is true (QP-I26 guard)", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: { clickRibbon: true, rescanQuickPrompts: true },
		});

		await captureEntry(entry, deps);

		const rescanCall = (
			deps.cdp.evaluate as unknown as ReturnType<typeof vi.fn>
		).mock.calls.find((c) =>
			String(c[0]).includes("quickPromptLibrary.rescan"),
		);
		expect(rescanCall).toBeDefined();
		// Async rescan MUST be awaited — the awaitPromise opt is set.
		expect(rescanCall?.[1]).toEqual({ awaitPromise: true });
	});

	it("does not rescan quick prompts when the flag is absent", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ initialState: { clickRibbon: true } });

		await captureEntry(entry, deps);

		const rescanCall = (
			deps.cdp.evaluate as unknown as ReturnType<typeof vi.fn>
		).mock.calls.find((c) =>
			String(c[0]).includes("quickPromptLibrary.rescan"),
		);
		expect(rescanCall).toBeUndefined();
	});

	it("opens the chat panel when initialState.clickRibbon is true", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ initialState: { clickRibbon: true } });

		await captureEntry(entry, deps);

		// clickRibbon opens the panel via the open-chat-view command
		// (deterministic), not the ribbon toggle — see I08.
		// The command is issued via the fire-and-forget executeCommand path (I18).
		expect(deps.cdp.executeCommand).toHaveBeenCalledWith(
			"agent-console:open-chat-view",
		);
	});

	it("detaches existing chat-view leaves then opens the panel via command (I08)", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ initialState: { clickRibbon: true } });

		await captureEntry(entry, deps);

		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const execMock = deps.cdp.executeCommand as ReturnType<typeof vi.fn>;
		const evalCalls = evalMock.mock.calls.map(
			(c: unknown[]) => c[0] as string,
		);
		const detachIdx = evalCalls.findIndex((sel) =>
			sel.includes("detachLeavesOfType"),
		);
		const openIdx = execMock.mock.calls.findIndex((c: unknown[]) =>
			(c[0] as string).includes("open-chat-view"),
		);
		// v1.1.0 restores the panel on reload and the ribbon is a TOGGLE, so
		// clicking it is unreliable (closes a restored panel / races restore).
		// Detach existing leaves, then open via the command (deterministic) (I08).
		expect(detachIdx).toBeGreaterThanOrEqual(0);
		expect(openIdx).toBeGreaterThanOrEqual(0);
		expect(evalMock.mock.invocationCallOrder[detachIdx]).toBeLessThan(
			execMock.mock.invocationCallOrder[openIdx],
		);
	});

	it("tolerates empty CDP output from the open-chat-view command (I18)", async () => {
		const deps = makeDeps();
		// Reproduce I18: opening the chat view triggers a fresh ACP agent
		// connection whose load drops the CDP Runtime.evaluate response, so the
		// open-chat-view command evaluate returns empty stdout and cdp.evaluate
		// throws. The command's side effect still lands; the capture must NOT fail.
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) =>
				expr.includes("open-chat-view")
					? Promise.reject(
							new Error(
								"CDP evaluate: empty output from obsidian",
							),
						)
					: Promise.resolve(undefined),
		);
		const entry = makeEntry({ initialState: { clickRibbon: true } });

		// The fix routes open-chat-view through the fire-and-forget executeCommand
		// path (tolerates empty stdout), not the throwing evaluate path.
		await expect(captureEntry(entry, deps)).resolves.toBeUndefined();
		expect(deps.cdp.executeCommand).toHaveBeenCalledWith(
			"agent-console:open-chat-view",
		);
	});

	it("opens a note when initialState.openNote is set", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ initialState: { openNote: "Example.md" } });

		await captureEntry(entry, deps);

		expect(deps.cdp.evaluate).toHaveBeenCalled();
		const calls = (deps.cdp.evaluate as ReturnType<typeof vi.fn>).mock
			.calls;
		const openCall = calls.find(
			(c: string[]) =>
				(c[0] as string).includes("openFile") ||
				(c[0] as string).includes("Example"),
		);
		expect(openCall).toBeDefined();
	});

	it("opens chat view when initialState.openChatView is true", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ initialState: { openChatView: true } });

		await captureEntry(entry, deps);

		expect(deps.cdp.executeCommand).toHaveBeenCalledWith(
			"agent-console:open-chat-view",
		);
	});

	it("waits for the tooltip after hoverSelector, before screenshot (I06)", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: { hoverSelector: '[aria-label="Agent Console"]' },
		});

		await captureEntry(entry, deps);

		expect(deps.cdp.hoverElement).toHaveBeenCalledWith(
			'[aria-label="Agent Console"]',
		);
		const waitMock = deps.cdp.waitForElement as ReturnType<typeof vi.fn>;
		const shotMock = deps.cdp.screenshot as ReturnType<typeof vi.fn>;
		const tooltipIdx = waitMock.mock.calls.findIndex(
			(c: unknown[]) => c[0] === ".tooltip",
		);
		// orchestrator must wait for the real .tooltip element (not the blind
		// SETTLE_MS) so the capture doesn't race Obsidian's tooltip show-delay.
		expect(tooltipIdx).toBeGreaterThanOrEqual(0);
		// and that wait must precede the screenshot
		expect(waitMock.mock.invocationCallOrder[tooltipIdx]).toBeLessThan(
			shotMock.mock.invocationCallOrder[0],
		);
	});

	it("reads and sends prompt when promptFile is set", async () => {
		const fixtureRoot = makeFixtureRoot();
		writeFileSync(
			path.join(fixtureRoot, "prompts", "hello.txt"),
			"Say hello",
		);
		const deps = makeDeps({ fixtureRoot });
		const entry = makeEntry({ promptFile: "hello.txt" });

		await captureEntry(entry, deps);

		expect(deps.readFile).toHaveBeenCalledWith(
			path.join(fixtureRoot, "prompts", "hello.txt"),
			"utf-8",
		);
		// Should evaluate something that sends the prompt text
		const calls = (deps.cdp.evaluate as ReturnType<typeof vi.fn>).mock
			.calls;
		const sendCall = calls.find((c: string[]) =>
			(c[0] as string).includes("prompt content"),
		);
		expect(sendCall).toBeDefined();
	});

	it("waits for response completion when promptFile is set", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ promptFile: "hello.txt" });

		await captureEntry(entry, deps);

		const selectors = (
			deps.cdp.waitForElement as ReturnType<typeof vi.fn>
		).mock.calls.map((c: string[]) => c[0] as string);
		expect(
			selectors.some((s) =>
				s.includes(
					".agent-client-loading-indicator.agent-client-hidden",
				),
			),
		).toBe(true);
	});

	it("waits for the assistant response to appear before waiting for completion (I07)", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ promptFile: "hello.txt" });

		await captureEntry(entry, deps);

		const waitMock = deps.cdp.waitForElement as ReturnType<typeof vi.fn>;
		const calls = waitMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const beganIdx = calls.findIndex((sel) =>
			sel.includes("agent-client-message-assistant"),
		);
		const doneIdx = calls.findIndex((sel) =>
			sel.includes("agent-client-loading-indicator.agent-client-hidden"),
		);
		// v1.1.0's Connecting/Sending phase keeps the loading indicator hidden,
		// so the orchestrator must first confirm the response began (assistant
		// element present) before waiting for the indicator to hide — otherwise
		// the hidden-wait resolves during Connecting and captures an empty
		// transcript.
		expect(beganIdx).toBeGreaterThanOrEqual(0);
		expect(doneIdx).toBeGreaterThanOrEqual(0);
		expect(waitMock.mock.invocationCallOrder[beganIdx]).toBeLessThan(
			waitMock.mock.invocationCallOrder[doneIdx],
		);
	});

	it("propagates timeout when the response never completes", async () => {
		const deps = makeDeps();
		(
			deps.cdp.waitForElement as ReturnType<typeof vi.fn>
		).mockImplementation((selector: string) =>
			selector.includes("loading-indicator")
				? Promise.reject(new Error("waitForElement: timeout"))
				: Promise.resolve(),
		);
		const entry = makeEntry({ promptFile: "hello.txt" });

		await expect(captureEntry(entry, deps)).rejects.toThrow(/timeout/);
		expect(deps.cdp.screenshot).not.toHaveBeenCalled();
	});

	it("opens a new tab for each prompt after the first", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ prompts: ["a.txt", "b.txt", "c.txt"] });

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: string[]) => c[0] as string);
		const newTabCalls = (
			deps.cdp.executeCommand as ReturnType<typeof vi.fn>
		).mock.calls.filter(
			// v1.2.0 rationalization removed `new-session-tab`; new tabs now
			// open via the surviving `new-chat` command (browser-tab model).
			(c: unknown[]) =>
				(c[0] as string).includes("agent-console:new-chat"),
		);
		expect(newTabCalls).toHaveLength(2); // 3 prompts -> 2 extra tabs
		expect(
			(deps.readFile as ReturnType<typeof vi.fn>).mock.calls,
		).toHaveLength(3);
		expect(evals.some((e) => e.includes("scrollTop"))).toBe(true);
	});

	it("hides hideSelectors via display:none before capturing", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			hideSelectors: [".agent-client-chat-input-container", ".foo"],
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: string[]) => c[0] as string);
		const hideCall = evals.find(
			(e) =>
				e.includes('style.display = "none"') &&
				e.includes(".agent-client-chat-input-container"),
		);
		expect(hideCall).toBeDefined();
		expect(deps.cdp.screenshot).toHaveBeenCalledTimes(1);
	});

	it("hides hideSelectors again before the settle, so elements a later step created are hidden too", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ hideSelectors: [".agent-client-chat-empty-state"], forbiddenText: ["Nope"] });
		await captureEntry(entry, deps);
		const ev = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const calls = ev.mock.calls.map((c: unknown[]) => String(c[0]));
		const hides = calls
			.map((c, i) => (c.includes('style.display = "none"') && c.includes(".agent-client-chat-empty-state") ? i : -1))
			.filter((i) => i >= 0);
		expect(hides.length).toBe(2);
		const rehide = hides[1];
		expect(calls[rehide]).toContain("__acRehide");
		// The cleanliness probe (it carries the entry's forbiddenText) runs after the re-hide.
		const probe = calls.findIndex((c) => c.includes("Nope"));
		expect(probe).toBeGreaterThan(rehide);
		expect(ev.mock.invocationCallOrder[rehide]).toBeLessThan(
			(deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0],
		);
	});

	it("types draftMessage into the composer without sending", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ draftMessage: "Draft this please" });

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: string[]) => c[0] as string);
		expect(evals.some((e) => e.includes("Draft this please"))).toBe(true);
		// a draft is never sent (no send-button / ribbon click for this entry)
		expect(deps.cdp.clickElement).not.toHaveBeenCalled();
	});

	it("attaches a fixture image via a synthetic drop and waits for the thumbnail", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ attachImage: "sample-diagram.png" });

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: string[]) => c[0] as string);
		// A drop event carrying a DataTransfer File built from the named asset
		// is dispatched on the input box (the only JS-dispatchable attach path).
		const dropEval = evals.find(
			(e) =>
				e.includes("DataTransfer") &&
				e.includes("DragEvent") &&
				e.includes("'drop'") &&
				e.includes("sample-diagram.png"),
		);
		expect(dropEval).toBeDefined();
		expect(dropEval).toContain(".agent-client-chat-input-box");
		// The thumbnail renders async (FileReader); the orchestrator waits for
		// the strip's image element before the assert/capture.
		expect(deps.cdp.waitForElement).toHaveBeenCalledWith(
			expect.stringContaining(
				".agent-client-attachment-preview-thumbnail",
			),
			expect.any(Number),
		);
	});

	it("force-reveals revealSelectors (opacity:1) before capture", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			revealSelectors: [".agent-client-attachment-preview-remove"],
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: string[]) => c[0] as string);
		// A hover-gated control (opacity:0 until :hover) is surfaced
		// declaratively since JS mouseover can't trigger CSS :hover.
		expect(
			evals.some(
				(e) =>
					e.includes("opacity") &&
					e.includes(".agent-client-attachment-preview-remove"),
			),
		).toBe(true);
	});

	it("runs postProcess on the output path when provided", async () => {
		const postProcess = vi.fn().mockResolvedValue(undefined);
		const deps = makeDeps({ postProcess });
		const entry = makeEntry({ name: "shot" });

		await captureEntry(entry, deps);

		expect(postProcess).toHaveBeenCalledTimes(1);
		expect(postProcess).toHaveBeenCalledWith(
			expect.stringContaining(
				path.join("docs", "public", "images", "shot.webp"),
			),
		);
	});

	it("toggles mobile emulation when mobile is true", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ mobile: true });

		await captureEntry(entry, deps);

		expect(deps.cdp.setMobileEmulation).toHaveBeenCalledWith(true);
		expect(deps.cdp.setMobileEmulation).toHaveBeenCalledWith(false);
		// on before screenshot, off after
		const calls = (deps.cdp.setMobileEmulation as ReturnType<typeof vi.fn>)
			.mock.calls;
		expect(calls[0][0]).toBe(true);
		expect(calls[1][0]).toBe(false);
	});

	it("scales crop by devicePixelRatio", async () => {
		const deps = makeDeps({ devicePixelRatio: 2 });
		const entry = makeEntry({
			crop: { x: 10, y: 20, width: 100, height: 50 },
			width: 200,
			height: 100,
		});

		await captureEntry(entry, deps);

		const sharpInstance = (
			deps.sharp as unknown as ReturnType<typeof vi.fn>
		).mock.results[0].value;
		const extractArg = sharpInstance.extract.mock.calls[0][0] as {
			left: number;
			top: number;
			width: number;
			height: number;
		};
		// floor(10*2)=20, floor(20*2)=40, ceil((10+100)*2)-20=200, ceil((20+50)*2)-40=100
		expect(extractArg.left).toBe(20);
		expect(extractArg.top).toBe(40);
		expect(extractArg.width).toBe(200);
		expect(extractArg.height).toBe(100);
	});

	it("uses cropSelector bounds when available", async () => {
		const deps = makeDeps();
		(
			deps.cdp.getElementBounds as ReturnType<typeof vi.fn>
		).mockResolvedValue({
			x: 10,
			y: 50,
			width: 30,
			height: 26,
		});
		const entry = makeEntry({
			cropSelector: ".my-icon",
			cropPadding: 16,
			crop: { x: 0, y: 0, width: 999, height: 999 }, // static fallback — should be ignored
		});

		await captureEntry(entry, deps);

		expect(deps.cdp.getElementBounds).toHaveBeenCalledWith(".my-icon", undefined);
		const sharpInstance = (
			deps.sharp as unknown as ReturnType<typeof vi.fn>
		).mock.results[0].value;
		// Bounds: x=10-16=-6→0, y=50-16=34, w=30+32=62, h=26+32=58, scaled by DPR 2
		const extractArg = sharpInstance.extract.mock.calls[0][0] as {
			left: number;
			top: number;
			width: number;
			height: number;
		};
		expect(extractArg.left).toBe(0); // max(0, (10-16)*2) = 0
		expect(extractArg.top).toBe(68); // floor(34*2)
		expect(extractArg.width).toBe(124); // ceil((0+62)*2) - 0 ... actually let's just check it's not 999*2
		expect(extractArg.width).not.toBe(1998);
		expect(sharpInstance.resize).not.toHaveBeenCalled();
	});

	it("passes cropSelectorLast to getElementBounds for last-match crop", async () => {
		const deps = makeDeps();
		(
			deps.cdp.getElementBounds as ReturnType<typeof vi.fn>
		).mockResolvedValue({ x: 10, y: 50, width: 30, height: 26 });
		const entry = makeEntry({
			cropSelector: ".repeated-section",
			cropSelectorLast: true,
			cropPadding: 16,
		});

		await captureEntry(entry, deps);

		expect(deps.cdp.getElementBounds).toHaveBeenCalledWith(
			".repeated-section",
			true,
		);
	});

	it("falls back to static crop when cropSelector matches nothing", async () => {
		const deps = makeDeps();
		(
			deps.cdp.getElementBounds as ReturnType<typeof vi.fn>
		).mockRejectedValue(new Error("no element matches"));
		const entry = makeEntry({
			cropSelector: ".missing",
			crop: { x: 5, y: 10, width: 100, height: 50 },
		});

		await captureEntry(entry, deps);

		const sharpInstance = (
			deps.sharp as unknown as ReturnType<typeof vi.fn>
		).mock.results[0].value;
		const extractArg = sharpInstance.extract.mock.calls[0][0] as {
			left: number;
			top: number;
		};
		// Should use static crop scaled by DPR: left = floor(5*2) = 10
		expect(extractArg.left).toBe(10);
		expect(extractArg.top).toBe(20);
	});

	it("propagates Cdp errors", async () => {
		const deps = makeDeps();
		(deps.cdp.screenshot as ReturnType<typeof vi.fn>).mockRejectedValue(
			new Error("screenshot timeout"),
		);
		const entry = makeEntry();

		await expect(captureEntry(entry, deps)).rejects.toThrow(
			"screenshot timeout",
		);
	});

	it("propagates sharp errors", async () => {
		const toFileMock = vi.fn().mockRejectedValue(new Error("disk full"));
		const sharpInstance = {
			extract: vi.fn().mockReturnThis(),
			resize: vi.fn().mockReturnThis(),
			webp: vi.fn().mockReturnThis(),
			toFile: toFileMock,
		};
		const sharpFactory = vi.fn().mockReturnValue(sharpInstance);
		const deps = makeDeps({
			sharp: sharpFactory as unknown as OrchestratorDeps["sharp"],
		});
		const entry = makeEntry();

		await expect(captureEntry(entry, deps)).rejects.toThrow("disk full");
	});

	it("restores sessions into tabs, drops the initial tab, activates the chosen one, and waits for awaitSelector (restoreSessions)", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				if (expr.includes("tabs[0]?.tabId"))
					return Promise.resolve("tab-initial");
				if (expr.includes("tabs.map"))
					return Promise.resolve(JSON.stringify(["t-emb", "t-itin"]));
				if (expr.includes("session-history-item"))
					return Promise.resolve(true);
				return Promise.resolve(undefined);
			},
		);
		const entry = makeEntry({
			initialState: {
				clickRibbon: true,
				restoreSessions: {
					titles: [
						"Explain vector embeddings",
						"Plan a 5-day Japan trip",
					],
					activeIndex: 0,
				},
			},
			awaitSelector: ".mermaid svg",
		});

		await captureEntry(entry, deps);

		const cmdCalls = (
			deps.cdp.executeCommand as ReturnType<typeof vi.fn>
		).mock.calls.map((c) => c[0] as string);
		expect(
			cmdCalls.filter((c) => c === "agent-console:open-session-history")
				.length,
		).toBe(2);
		const evalCalls = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c) => c[0] as string);
		expect(
			evalCalls.some(
				(e) =>
					e.includes("Explain vector embeddings") &&
					e.includes("restore"),
			),
		).toBe(true);
		expect(
			evalCalls.some(
				(e) =>
					e.includes("Plan a 5-day Japan trip") &&
					e.includes("restore"),
			),
		).toBe(true);
		expect(
			evalCalls.some(
				(e) => e.includes("removeTab") && e.includes("tab-initial"),
			),
		).toBe(true);
		expect(
			evalCalls.some(
				(e) => e.includes("setActiveTab") && e.includes("t-emb"),
			),
		).toBe(true);
		const waitCalls = (
			deps.cdp.waitForElement as ReturnType<typeof vi.fn>
		).mock.calls.map((c) => c[0] as string);
		expect(waitCalls.some((w) => w.includes(".mermaid svg"))).toBe(true);
	});
	// The history modal mounts before its rows render. The isolated driver's
	// direct CDP session is fast enough to look before they do (PR 2c run).
	it("waits for the session's row to render in the history modal before giving up (restoreSessions)", async () => {
		const deps = makeDeps();
		let looks = 0;
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((expr: string) => {
			if (expr.includes("tabs[0]?.tabId")) return Promise.resolve("tab-initial");
			if (expr.includes("tabs.map")) return Promise.resolve(JSON.stringify(["t1"]));
			if (expr.includes("session-history-item")) return Promise.resolve(++looks < 3 ? [] : true);
			return Promise.resolve(undefined);
		});
		await captureEntry(makeEntry({ initialState: { clickRibbon: true, restoreSessions: { titles: ["Newsletter"] } } }), deps);
		expect(looks).toBe(3);
	});

	it("names the rows the history showed when the session's row never renders (restoreSessions)", async () => {
		vi.useFakeTimers();
		try {
			const deps = makeDeps();
			(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((expr: string) => {
				if (expr.includes("tabs[0]?.tabId")) return Promise.resolve("tab-initial");
				if (expr.includes("session-history-item")) return Promise.resolve(["Japan trip", "Meeting prep"]);
				return Promise.resolve(undefined);
			});
			const done = expect(
				captureEntry(makeEntry({ initialState: { clickRibbon: true, restoreSessions: { titles: ["Newsletter"] } } }), deps),
			).rejects.toThrow(/no session-history row matching "Newsletter" \(the history shows "Japan trip", "Meeting prep"\)/);
			await vi.advanceTimersByTimeAsync(30_000);
			await done;
		} finally {
			vi.useRealTimers();
		}
	});

	it("reconnectActive clicks Reload on the active tab and waits for the model dropdown after restore", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				if (expr.includes("chat-view-header"))
					return Promise.resolve(
						JSON.stringify({ header: "Claude Code", sel: 1 }),
					);
				if (expr.includes("tabs[0]?.tabId"))
					return Promise.resolve("tab-initial");
				if (expr.includes("tabs.map"))
					return Promise.resolve(
						JSON.stringify(["t-japan", "t-launch"]),
					);
				if (expr.includes("session-history-item"))
					return Promise.resolve(true);
				// The Reload click probe returns Boolean(button-found).
				if (expr.includes('aria-label^="Reload"'))
					return Promise.resolve(true);
				return Promise.resolve(undefined);
			},
		);
		const entry = makeEntry({
			initialState: {
				clickRibbon: true,
				restoreSessions: {
					titles: ["Japan trip", "Launch check"],
					activeIndex: 1,
					requireActiveHeaderIncludes: "Claude Code",
					reconnectActive: true,
				},
			},
		});

		await captureEntry(entry, deps);

		const evalCalls = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c) => c[0] as string);
		// The active tab is reconnected via a Reload click so its capability
		// handshake renders the model/mode toolbar.
		expect(
			evalCalls.some(
				(e) =>
					e.includes('aria-label^="Reload"') && e.includes("click"),
			),
		).toBe(true);
		const waitCalls = (
			deps.cdp.waitForElement as ReturnType<typeof vi.fn>
		).mock.calls.map((c) => c[0] as string);
		expect(
			waitCalls.some((w) =>
				w.includes(".agent-client-toolbar-dropdown-label"),
			),
		).toBe(true);
	});
	it("retries the restore when the active panel fails the header/callout guard, then succeeds (restore-race)", async () => {
		const deps = makeDeps();
		let verifyCall = 0;
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				if (expr.includes("chat-view-header")) {
					verifyCall++;
					// Attempt 1 lands on the empty Claude Code auto tab (no
					// callout); the retry lands on the intended Kiro CLI session.
					return Promise.resolve(
						JSON.stringify(
							verifyCall === 1
								? { header: "Claude Code", sel: 0 }
								: { header: "Kiro CLI", sel: 2 },
						),
					);
				}
				if (expr.includes("tabs[0]?.tabId"))
					return Promise.resolve("tab-initial");
				if (expr.includes("tabs.map"))
					return Promise.resolve(
						JSON.stringify(["t-japan", "t-launch", "t-news"]),
					);
				if (expr.includes("session-history-item"))
					return Promise.resolve(true);
				return Promise.resolve(undefined);
			},
		);
		const entry = makeEntry({
			initialState: {
				clickRibbon: true,
				restoreSessions: {
					titles: ["Japan trip", "Launch check", "Newsletter"],
					activeIndex: 1,
					requireActiveHeaderIncludes: "Kiro CLI",
					requireActiveSelector: ".callout",
				},
			},
			awaitSelector: ".callout",
		});

		await captureEntry(entry, deps);

		// Verified twice (attempt 1 failed the guard, attempt 2 passed).
		expect(verifyCall).toBe(2);
		// Two full restore attempts × 3 titles = 6 session-history opens.
		const cmdCalls = (
			deps.cdp.executeCommand as ReturnType<typeof vi.fn>
		).mock.calls.map((c) => c[0] as string);
		expect(
			cmdCalls.filter((c) => c === "agent-console:open-session-history")
				.length,
		).toBe(6);
	}, 20000);

	it("throws when the restore guard never passes after the retry budget (restore-race)", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				// Always the wrong (empty Claude Code) tab — guard never passes.
				if (expr.includes("chat-view-header"))
					return Promise.resolve(
						JSON.stringify({ header: "Claude Code", sel: 0 }),
					);
				if (expr.includes("tabs[0]?.tabId"))
					return Promise.resolve("tab-initial");
				if (expr.includes("tabs.map"))
					return Promise.resolve(
						JSON.stringify(["t-japan", "t-launch", "t-news"]),
					);
				if (expr.includes("session-history-item"))
					return Promise.resolve(true);
				return Promise.resolve(undefined);
			},
		);
		const entry = makeEntry({
			initialState: {
				clickRibbon: true,
				restoreSessions: {
					titles: ["Japan trip", "Launch check", "Newsletter"],
					activeIndex: 1,
					requireActiveHeaderIncludes: "Kiro CLI",
					requireActiveSelector: ".callout",
				},
			},
			awaitSelector: ".callout",
		});

		await expect(captureEntry(entry, deps)).rejects.toThrow(
			/restoreSessions verification failed/,
		);
	}, 20000);

	it("seeds labeled tabs and forces their states for forceTabStates (tab-status-dropdown)", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				if (expr.includes("tabs[0].agentId"))
					return Promise.resolve("claude-code-acp");
				if (expr.includes("tabs[0].tabId"))
					return Promise.resolve("tab-initial");
				if (expr.includes(FORCED_TAB_STATES_READ))
					return Promise.resolve(
						JSON.stringify({ id0: "ready", id1: "busy", id2: "permission", id3: "error", id4: "disconnected" }),
					);
				if (expr.includes("tabs.map"))
					return Promise.resolve(
						JSON.stringify(["id0", "id1", "id2", "id3", "id4"]),
					);
				return Promise.resolve(undefined);
			},
		);
		const labels = [
			"Draft newsletter",
			"Summarize meeting notes",
			"Reorganize vault notes",
			"Import reading list",
			"Plan Japan itinerary",
		];
		const states = [
			"ready",
			"busy",
			"permission",
			"error",
			"disconnected",
		] as const;
		const entry = makeEntry({
			cropSelector: ".menu",
			initialState: {
				clickRibbon: true,
				forceTabStates: labels.map((label, i) => ({
					label,
					state: states[i],
				})),
			},
		});

		await captureEntry(entry, deps);

		const evalCalls = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c) => c[0] as string);
		// Native menus disabled so the chevron dropdown is a DOM .menu.
		expect(
			evalCalls.some((e) =>
				e.includes('setConfig("nativeMenus", false)'),
			),
		).toBe(true);
		// One labeled addTab per spec.
		for (const label of labels) {
			expect(
				evalCalls.some(
					(e) => e.includes("addTab(") && e.includes(label),
				),
			).toBe(true);
		}
		// The initial auto-labeled tab is dropped.
		expect(
			evalCalls.some((e) => e.includes('removeTab("tab-initial")')),
		).toBe(true);
		// Each seeded tab is forced into its declared state, in order.
		states.forEach((state, i) => {
			expect(
				evalCalls.some(
					(e) =>
						e.includes("setTabState(") &&
						e.includes(`"id${i}"`) &&
						e.includes(state),
				),
			).toBe(true);
		});
	}, 15000);

	// A fake tab manager: setTabState writes the state, and a tab's session that
	// finishes connecting after the force reports "ready" over it (the live
	// panel re-derives its state on that lifecycle change), as in the two
	// isolated runs where stoppedUnseen and error rendered as ready.
	function fakeTabManager(
		ids: string[],
		overwrite: (id: string, state: string, event: "eval" | "click") => boolean,
	) {
		const states: Record<string, string> = Object.fromEntries(ids.map((id) => [id, "ready"]));
		const lateConnect = (event: "eval" | "click") => {
			for (const id of ids) if (overwrite(id, states[id], event)) states[id] = "ready";
		};
		const evaluate = (expr: string) => {
			lateConnect("eval");
			if (expr.includes("tabs[0].agentId")) return Promise.resolve("claude-code-acp");
			if (expr.includes("tabs[0].tabId")) return Promise.resolve("tab-initial");
			if (expr.includes(FORCED_TAB_STATES_READ)) return Promise.resolve(JSON.stringify(states));
			if (expr.includes("tabs.map")) return Promise.resolve(JSON.stringify(ids));
			const m = /setTabState\("([^"]+)", "([^"]+)"\)/.exec(expr);
			if (m) states[m[1]] = m[2];
			return Promise.resolve(undefined);
		};
		return { states, evaluate, lateConnect };
	}
	const dropdownEntry = () =>
		makeEntry({
			cropSelector: ".agent-client-tab-list",
			initialState: {
				clickRibbon: true,
				forceTabStates: [
					{ label: "Draft newsletter", state: "doneUnseen" },
					{ label: "Summarize meeting notes", state: "busy" },
					{ label: "Long research report", state: "stoppedUnseen" },
					{ label: "Import reading list", state: "error" },
				],
				clickSelector: ".agent-client-tab-bar-chevron",
				waitSelector: ".agent-client-tab-list",
			},
		});
	const declared = { id0: "doneUnseen", id1: "busy", id2: "stoppedUnseen", id3: "error" };

	it("re-forces a tab state a late session connect overwrote, so the shot shows every declared state", async () => {
		const deps = makeDeps();
		const hit = new Set<string>();
		// id2 and id3 connect late: each is overwritten once, right after its force.
		const tm = fakeTabManager(["id0", "id1", "id2", "id3"], (id, state, event) => {
			if (event !== "eval" || (id !== "id2" && id !== "id3")) return false;
			if (state === "ready" || hit.has(id)) return false;
			hit.add(id);
			return true;
		});
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(tm.evaluate);

		await captureEntry(dropdownEntry(), deps);

		expect(tm.states).toEqual(declared);
		expect(deps.cdp.screenshot).toHaveBeenCalledTimes(1);
	}, 20000);

	it("fails the entry, naming the tab, when a forced tab state never holds", async () => {
		vi.useFakeTimers();
		try {
			const deps = makeDeps();
			const tm = fakeTabManager(["id0", "id1", "id2", "id3"], (id, state) => id === "id3" && state !== "ready");
			(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(tm.evaluate);
			const done = expect(captureEntry(dropdownEntry(), deps)).rejects.toThrow(
				/forceTabStates: "Import reading list" shows ready, not error/,
			);
			await vi.advanceTimersByTimeAsync(60_000);
			await done;
			expect(deps.cdp.screenshot).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	it("fails the entry when a forced tab state is lost after the tab list opens", async () => {
		const deps = makeDeps();
		let opened = false;
		const tm = fakeTabManager(["id0", "id1", "id2", "id3"], (id, state, event) => {
			if (event === "click") opened = true;
			return opened && id === "id2" && state !== "ready";
		});
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(tm.evaluate);
		(deps.cdp.clickWithCoords as ReturnType<typeof vi.fn>).mockImplementation(() => {
			tm.lateConnect("click");
			return Promise.resolve();
		});

		await expect(captureEntry(dropdownEntry(), deps)).rejects.toThrow(
			/forceTabStates: "Long research report" shows ready, not stoppedUnseen/,
		);
		expect(deps.cdp.screenshot).not.toHaveBeenCalled();
	}, 20000);
});

describe("captureAll", () => {
	it("processes all entries sequentially", async () => {
		const deps = makeDeps();
		const entries = [makeEntry({ name: "a" }), makeEntry({ name: "b" })];

		const results = await captureAll(entries, deps);

		expect(results).toHaveLength(2);
		expect(results[0]).toEqual({ name: "a", success: true });
		expect(results[1]).toEqual({ name: "b", success: true });
		expect(deps.cdp.screenshot).toHaveBeenCalledTimes(2);
	});

	it("continues on error and reports failures", async () => {
		const deps = makeDeps();
		let callCount = 0;
		(deps.cdp.screenshot as ReturnType<typeof vi.fn>).mockImplementation(
			() => {
				callCount++;
				if (callCount === 1)
					return Promise.reject(new Error("first failed"));
				return Promise.resolve();
			},
		);
		const entries = [
			makeEntry({ name: "fail" }),
			makeEntry({ name: "pass" }),
		];

		const results = await captureAll(entries, deps);

		expect(results[0]).toEqual({
			name: "fail",
			success: false,
			error: "first failed",
		});
		expect(results[1]).toEqual({ name: "pass", success: true });
	});

	it("filters entries by name when filter is provided", async () => {
		const deps = makeDeps();
		const entries = [makeEntry({ name: "a" }), makeEntry({ name: "b" })];

		const results = await captureAll(entries, deps, { filter: "a" });

		expect(results).toHaveLength(1);
		expect(results[0].name).toBe("a");
		expect(deps.cdp.screenshot).toHaveBeenCalledTimes(1);
	});

	it("filters a comma-separated list of names, in manifest order", async () => {
		const deps = makeDeps();
		const entries = [makeEntry({ name: "a" }), makeEntry({ name: "b" }), makeEntry({ name: "c" })];
		const results = await captureAll(entries, deps, { filter: "c, a" });
		expect(results.map((r) => r.name)).toEqual(["a", "c"]);
	});

	it("throws, naming them, when some listed names match no entry", async () => {
		const deps = makeDeps();
		await expect(captureAll([makeEntry({ name: "a" })], deps, { filter: "a,zzz" })).rejects.toThrow(/zzz/);
	});

	it("throws when filter matches no entries", async () => {
		const deps = makeDeps();
		const entries = [makeEntry({ name: "a" })];

		await expect(
			captureAll(entries, deps, { filter: "zzz" }),
		).rejects.toThrow(/no manifest entry matches filter/i);
	});

	it("brackets each capture with the acp-capturing body marker (set before, cleared after)", async () => {
		const deps = makeDeps();
		const entries = [makeEntry({ name: "a" })];

		await captureAll(entries, deps);

		const evalExprs = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c) => c[0] as string);
		// The Fixture theme gates its capture-only hides on body.acp-capturing,
		// so the marker MUST be set before any capture step and cleared after.
		expect(evalExprs[0]).toBe(
			`document.body.classList.add("acp-capturing")`,
		);
		expect(evalExprs[evalExprs.length - 1]).toBe(
			`document.body.classList.remove("acp-capturing")`,
		);
	});

	it("clears the acp-capturing marker even when the capture fails", async () => {
		const deps = makeDeps();
		(deps.cdp.screenshot as ReturnType<typeof vi.fn>).mockRejectedValue(
			new Error("boom"),
		);
		const entries = [makeEntry({ name: "fail" })];

		const results = await captureAll(entries, deps);

		expect(results[0]).toEqual({
			name: "fail",
			success: false,
			error: "boom",
		});
		// A failed shot must not leave the fixtures vault with chrome hidden for
		// a subsequent interactive smoke test.
		const evalExprs = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c) => c[0] as string);
		expect(evalExprs).toContain(
			`document.body.classList.remove("acp-capturing")`,
		);
	});
});

describe("captureEntry — group crop (cropSelectors)", () => {
	it("unions selector bounds and center-pads to target dims via extend", async () => {
		const deps = makeDeps({ devicePixelRatio: 1 });
		(
			deps.cdp.getElementBounds as ReturnType<typeof vi.fn>
		).mockImplementation((sel: string) =>
			Promise.resolve(
				sel === ".a"
					? { x: 100, y: 80, width: 30, height: 26 }
					: { x: 160, y: 80, width: 30, height: 26 },
			),
		);
		const entry = makeEntry({
			name: "group-shot",
			width: 300,
			height: 96,
			cropSelectors: [".a", ".b"],
			cropPadding: 16,
		});

		await captureEntry(entry, deps);

		const sharpInstance = (
			deps.sharp as unknown as ReturnType<typeof vi.fn>
		).mock.results[0].value;
		// union of .a/.b = {x:100,y:80,w:90,h:26}; +16 padding -> {x:84,y:64,w:122,h:58}
		expect(sharpInstance.extract).toHaveBeenCalledWith({
			left: 84,
			top: 64,
			width: 122,
			height: 58,
		});
		// bg sampled from the content's top-left 1x1 pixel
		expect(sharpInstance.extract).toHaveBeenCalledWith({
			left: 0,
			top: 0,
			width: 1,
			height: 1,
		});
		// center-pad 122x58 content into 300x96: dw=178 -> 89/89, dh=38 -> 19/19
		expect(sharpInstance.extend).toHaveBeenCalledWith({
			top: 19,
			bottom: 19,
			left: 89,
			right: 89,
			background: { r: 20, g: 20, b: 20, alpha: 1 },
		});
		// group crops never resize (would distort the framed content)
		expect(sharpInstance.resize).not.toHaveBeenCalled();
		expect(sharpInstance.toFile).toHaveBeenCalledWith(
			path.join(
				"/fake/repo",
				"docs",
				"public",
				"images",
				"group-shot.webp",
			),
		);
	});

	it("throws when group-crop content exceeds the target dimensions", async () => {
		const deps = makeDeps({ devicePixelRatio: 1 });
		(
			deps.cdp.getElementBounds as ReturnType<typeof vi.fn>
		).mockResolvedValue({
			x: 0,
			y: 0,
			width: 500,
			height: 400,
		});
		const entry = makeEntry({
			name: "too-big",
			width: 100,
			height: 100,
			cropSelectors: [".big"],
		});

		await expect(captureEntry(entry, deps)).rejects.toThrow(
			/exceeds target/,
		);
	});

	it("fails hard when a group selector matches nothing (no silent fallback)", async () => {
		const deps = makeDeps({ devicePixelRatio: 1 });
		(
			deps.cdp.getElementBounds as ReturnType<typeof vi.fn>
		).mockRejectedValue(
			new Error("getElementBounds: no element matches selector .missing"),
		);
		const entry = makeEntry({
			name: "missing-member",
			cropSelectors: [".present", ".missing"],
		});

		await expect(captureEntry(entry, deps)).rejects.toThrow(
			/no element matches/,
		);
	});
});

describe("captureEntry — single cropSelector clamp (bad-extract-area hardening)", () => {
	it("clamps a single cropSelector crop to the captured image bounds (prevents sharp 'bad extract area')", async () => {
		const deps = makeDeps(); // metadata 1400×760, devicePixelRatio 2
		(
			deps.cdp.getElementBounds as ReturnType<typeof vi.fn>
		).mockResolvedValue({
			x: 660,
			y: 100,
			width: 120,
			height: 60,
		});
		const entry = makeEntry({ cropSelector: ".edge-el", cropPadding: 12 });

		await captureEntry(entry, deps);

		const sharpInstance = (
			deps.sharp as unknown as ReturnType<typeof vi.fn>
		).mock.results[0].value;
		const arg = sharpInstance.extract.mock.calls[0][0] as {
			left: number;
			top: number;
			width: number;
			height: number;
		};
		const imgW = 1400;
		const imgH = 760;
		// The element + padding overruns the right edge; the crop must stay inside
		// the image — the invariant a real sharp.extract enforces.
		expect(arg.left + arg.width).toBeLessThanOrEqual(imgW);
		expect(arg.top + arg.height).toBeLessThanOrEqual(imgH);
		// Clamped to the right edge, not zeroed/negative.
		expect(arg.width).toBe(imgW - arg.left);
		expect(arg.width).toBeGreaterThan(0);
	});

	it("leaves a single cropSelector crop unchanged when it fits within the image", async () => {
		const deps = makeDeps();
		(
			deps.cdp.getElementBounds as ReturnType<typeof vi.fn>
		).mockResolvedValue({
			x: 100,
			y: 100,
			width: 120,
			height: 60,
		});
		const entry = makeEntry({ cropSelector: ".inner-el", cropPadding: 12 });

		await captureEntry(entry, deps);

		const sharpInstance = (
			deps.sharp as unknown as ReturnType<typeof vi.fn>
		).mock.results[0].value;
		const arg = sharpInstance.extract.mock.calls[0][0] as {
			left: number;
			top: number;
			width: number;
			height: number;
		};
		// Well within 1400×760 → clamp is a no-op; width/height equal the full
		// padded crop scaled by DPR (cropRect {88,88,144,84} × 2).
		const expected = scaleRectByDevicePixelRatio(
			{ x: 88, y: 88, width: 144, height: 84 },
			2,
		);
		expect(arg.width).toBe(expected.width);
		expect(arg.height).toBe(expected.height);
		expect(arg.left + arg.width).toBeLessThanOrEqual(1400);
	});
});

describe("captureEntry — screen capture mode (popovers)", () => {
	it("uses screenCaptureRegion (not dev:screenshot) and the window scale factor for screen mode", async () => {
		const deps = makeDeps();
		const entry = {
			name: "mode-selection",
			width: 100,
			height: 50,
			crop: { x: 10, y: 20, width: 100, height: 50 },
			captureMode: "screen" as const,
			initialState: {
				openNote: "Welcome.md",
				clickRibbon: true,
				clickSelector: ".agent-client-toolbar-dropdown",
			},
		};

		await captureEntry(entry, deps);

		// screen mode must NOT use dev:screenshot
		expect(deps.cdp.screenshot).not.toHaveBeenCalled();
		// it must capture the window's screen region from getWindowBounds
		expect(deps.cdp.getWindowBounds).toHaveBeenCalled();
		expect(deps.cdp.screenCaptureRegion).toHaveBeenCalledWith(
			expect.stringContaining("mode-selection-raw.png"),
			{ x: 100, y: 50, width: 800, height: 600 },
		);
		const sharpInstance = (deps.sharp as ReturnType<typeof vi.fn>).mock
			.results[0].value;
		// screen-mode crops are authored in raw px and applied as-is
		// (effectiveDpr = 1), NOT scaled by the window scaleFactor — so the
		// crop {x:10,y:20,w:100,h:50} extracts exactly that region.
		expect(sharpInstance.extract).toHaveBeenCalledWith({
			left: 10,
			top: 20,
			width: 100,
			height: 50,
		});
	});

	it("contextMenuSelector right-clicks the target, then waits for the menu (F15)", async () => {
		const deps = makeDeps();
		const entry = {
			name: "tab-ai-rename-menu",
			width: 100,
			height: 50,
			crop: { x: 0, y: 0, width: 100, height: 50 },
			initialState: {
				clickRibbon: true,
				contextMenuSelector: ".agent-client-tab",
			},
		};

		await captureEntry(entry, deps);

		const ctx = deps.cdp.contextMenuWithCoords as ReturnType<typeof vi.fn>;
		expect(ctx).toHaveBeenCalledWith(".agent-client-tab");
		// A left click must NOT be used for a context menu.
		expect(deps.cdp.clickWithCoords).not.toHaveBeenCalled();
		// The menu is waited for before the capture.
		const wait = deps.cdp.waitForElement as ReturnType<typeof vi.fn>;
		const menuWait = wait.mock.calls.findIndex((c) => c[0] === ".menu");
		expect(menuWait).toBeGreaterThanOrEqual(0);
		const shotOrder = (deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock
			.invocationCallOrder[0];
		expect(ctx.mock.invocationCallOrder[0]).toBeLessThan(shotOrder);
		expect(wait.mock.invocationCallOrder[menuWait]).toBeLessThan(shotOrder);
	});

	it("floats the fixtures window before screen capture and restores it after (I13)", async () => {
		const deps = makeDeps();
		const entry = {
			name: "mode-selection",
			width: 100,
			height: 50,
			crop: { x: 0, y: 0, width: 100, height: 50 },
			captureMode: "screen" as const,
			promptFile: "connect.txt",
			initialState: { clickRibbon: true, clickSelector: ".x" },
		};

		await captureEntry(entry, deps);

		const aot = deps.cdp.setWindowAlwaysOnTop as ReturnType<typeof vi.fn>;
		// Floated on (true) and restored off (false).
		expect(aot).toHaveBeenCalledWith(true);
		expect(aot).toHaveBeenCalledWith(false);
		// The float must precede the screencapture; the restore must follow it.
		const order = aot.mock.invocationCallOrder;
		const capOrder = (
			deps.cdp.screenCaptureRegion as ReturnType<typeof vi.fn>
		).mock.invocationCallOrder[0];
		expect(order[0]).toBeLessThan(capOrder); // setTrue before capture
		expect(order[order.length - 1]).toBeGreaterThan(capOrder); // setFalse after
	});

	it("restores alwaysOnTop even when the capture throws — the window never lingers over the daily vault (I13)", async () => {
		const deps = makeDeps();
		(
			deps.cdp.screenCaptureRegion as ReturnType<typeof vi.fn>
		).mockRejectedValue(new Error("screencapture boom"));
		const entry = {
			name: "mode-selection",
			width: 100,
			height: 50,
			crop: { x: 0, y: 0, width: 100, height: 50 },
			captureMode: "screen" as const,
			promptFile: "connect.txt",
			initialState: { clickRibbon: true, clickSelector: ".x" },
		};

		await expect(captureEntry(entry, deps)).rejects.toThrow(/boom/);
		// Finally restored the float despite the throw.
		expect(deps.cdp.setWindowAlwaysOnTop).toHaveBeenCalledWith(false);
	});

	it("does NOT float the window for window-mode (dev:screenshot) entries (I13)", async () => {
		const deps = makeDeps();
		const entry = {
			name: "ribbon-icon",
			width: 100,
			height: 50,
			crop: { x: 0, y: 0, width: 100, height: 50 },
			initialState: { openNote: "Welcome.md" },
		};

		await captureEntry(entry, deps);

		// Window mode uses dev:screenshot (renderer capture) — immune to
		// z-order — so no float/restore is needed.
		expect(deps.cdp.setWindowAlwaysOnTop).not.toHaveBeenCalled();
		expect(deps.cdp.screenshot).toHaveBeenCalled();
	});

	it("clicks the dropdown via clickWithCoords and does NOT wait for .menu in screen mode", async () => {
		const deps = makeDeps();
		const entry = {
			name: "model-selection",
			width: 100,
			height: 50,
			crop: { x: 0, y: 0, width: 100, height: 50 },
			captureMode: "screen" as const,
			initialState: {
				clickRibbon: true,
				clickSelector: ".agent-client-toolbar-dropdown:last-child",
			},
		};

		await captureEntry(entry, deps);

		expect(deps.cdp.clickWithCoords).toHaveBeenCalledWith(
			".agent-client-toolbar-dropdown:last-child",
		);
		// .menu never resolves in the DOM for a native popup; screen mode must
		// not block on it. waitForElement is only used to wait for the click
		// target to exist (the dropdown), never for ".menu".
		const waitCalls = (deps.cdp.waitForElement as ReturnType<typeof vi.fn>)
			.mock.calls;
		expect(waitCalls.every((c: unknown[]) => c[0] !== ".menu")).toBe(true);
	});

	it("waits for the send button to go idle (loading-indicator hidden) before screen capture, without requiring an assistant response (I09)", async () => {
		const deps = makeDeps();
		const entry = {
			name: "mode-selection",
			width: 100,
			height: 50,
			crop: { x: 0, y: 0, width: 100, height: 50 },
			captureMode: "screen" as const,
			promptFile: "connect.txt",
			initialState: {
				clickRibbon: true,
				clickSelector:
					'.agent-client-tab-panel:not([style*="none"]) .agent-client-toolbar-dropdown:first-child',
			},
		};

		await captureEntry(entry, deps);

		const waitMock = deps.cdp.waitForElement as ReturnType<typeof vi.fn>;
		const calls = waitMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const idleIdx = calls.findIndex((sel) =>
			sel.includes("agent-client-loading-indicator.agent-client-hidden"),
		);
		const screenMock = deps.cdp.screenCaptureRegion as ReturnType<
			typeof vi.fn
		>;

		// The connect prompt for a popover shot puts a turn in-flight; the
		// send/stop button shows a red STOP square while isSending is true (the
		// button and the loading indicator are gated on the same flag). The
		// capture must wait for the indicator to hide (== button idle) before
		// the screen capture (I09).
		expect(idleIdx).toBeGreaterThanOrEqual(0);
		expect(waitMock.mock.invocationCallOrder[idleIdx]).toBeLessThan(
			screenMock.mock.invocationCallOrder[0],
		);
		// Regression guard: screen mode must NOT wait for an assistant response
		// element. A popover does not need the response, and the connect turn
		// may end without ever streaming one — requiring it would hang the
		// capture (observed: a "Hi" connect turn that finished with zero
		// assistant messages, send button already idle).
		expect(
			calls.some((sel) => sel.includes("agent-client-message-assistant")),
		).toBe(false);
	});
});

describe("captureEntry — screen-window (full-window framed hero)", () => {
	it("captures the full OS window (real chrome), skips the crop, and frames chrome:none", async () => {
		const sharpInstance = {
			extract: vi.fn().mockReturnThis(),
			resize: vi.fn().mockReturnThis(),
			extend: vi.fn().mockReturnThis(),
			raw: vi.fn().mockReturnThis(),
			png: vi.fn().mockReturnThis(),
			webp: vi.fn().mockReturnThis(),
			toFile: vi.fn().mockResolvedValue(undefined),
			// Raw capture larger than the target width → downscale-to-width.
			metadata: vi.fn().mockResolvedValue({ width: 2400, height: 1500 }),
			toBuffer: vi.fn().mockResolvedValue(Buffer.from("rawpng")),
		};
		const sharp = vi.fn().mockReturnValue(sharpInstance);
		const frameImage = vi.fn().mockResolvedValue(undefined);
		const deps = makeDeps({
			sharp: sharp as unknown as OrchestratorDeps["sharp"],
			frameImage,
		});
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				if (expr.includes("chat-view-header"))
					return Promise.resolve(
						JSON.stringify({ header: "Kiro CLI", sel: 2 }),
					);
				if (expr.includes("tabs[0]?.tabId"))
					return Promise.resolve("tab-initial");
				if (expr.includes("tabs.map"))
					return Promise.resolve(
						JSON.stringify(["t-japan", "t-launch", "t-news"]),
					);
				if (expr.includes("session-history-item"))
					return Promise.resolve(true);
				return Promise.resolve(undefined);
			},
		);
		const entry = makeEntry({
			width: 1200,
			height: 750,
			captureMode: "screen-window",
			frame: { chrome: "none" },
			placement: "hero",
			initialState: {
				openNotes: ["Weekly review.md", "Reading list.base"],
				clickRibbon: true,
				restoreSessions: {
					titles: ["Japan trip", "Launch check", "Newsletter"],
					activeIndex: 1,
					requireActiveHeaderIncludes: "Kiro CLI",
					requireActiveSelector: ".callout",
				},
			},
			awaitSelector: ".callout",
		});

		await captureEntry(entry, deps);

		// Setup: clears the stale device-metrics override, pins the window,
		// floats + focuses it (active traffic lights).
		expect(deps.cdp.clearViewport).toHaveBeenCalled();
		expect(deps.cdp.setWindowBounds).toHaveBeenCalled();
		expect(deps.cdp.setWindowAlwaysOnTop).toHaveBeenCalledWith(true);
		expect(deps.cdp.focusWindow).toHaveBeenCalled();
		// Capture: full OS window via screencapture, NOT dev:screenshot.
		expect(deps.cdp.screenCaptureRegion).toHaveBeenCalled();
		expect(deps.cdp.screenshot).not.toHaveBeenCalled();
		// No crop — the full-window capture IS the content; downscaled to width.
		expect(sharpInstance.extract).not.toHaveBeenCalled();
		expect(sharpInstance.resize).toHaveBeenCalledWith(1200);
		expect(sharpInstance.toFile).toHaveBeenCalled();
		// Framed chrome-less (real macOS chrome already in the capture).
		expect(frameImage).toHaveBeenCalled();
		const frameOpts = (frameImage.mock.calls[0] as unknown[])[1] as {
			chrome: string;
		};
		expect(frameOpts.chrome).toBe("none");
		// openNotes: first replaces the leaf (false), the rest open as tabs.
		const evalCalls = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c) => c[0] as string);
		expect(
			evalCalls.some(
				(e) =>
					e.includes("openLinkText") &&
					e.includes("Weekly review.md") &&
					e.includes("false"),
			),
		).toBe(true);
		expect(
			evalCalls.some(
				(e) =>
					e.includes("openLinkText") &&
					e.includes("Reading list.base") &&
					e.includes('"tab"'),
			),
		).toBe(true);
		// un-floats afterward so the window never lingers over the daily vault.
		expect(deps.cdp.setWindowAlwaysOnTop).toHaveBeenCalledWith(false);
	}, 20000);
});

describe("captureEntry — content guard (I11 follow-up)", () => {
	const imagesDir = path.join("/fake/repo", "docs", "public", "images");

	it("throws and unlinks the output when distinct colors fall below the floor", async () => {
		const deps = makeDeps();
		// A uniform (blank) capture: 1 distinct color, below the global floor.
		(deps.loadRaw as ReturnType<typeof vi.fn>).mockResolvedValue({
			data: Buffer.from([10, 10, 10, 255, 10, 10, 10, 255]),
			channels: 4,
		});
		const entry = makeEntry({ name: "blank-shot" });

		await expect(captureEntry(entry, deps)).rejects.toThrow(
			/distinct color|content guard|below the floor/i,
		);
		// (b): the degraded file is deleted so it can't be staged.
		expect(deps.unlink).toHaveBeenCalledWith(
			path.join(imagesDir, "blank-shot.webp"),
		);
	});

	it("passes (no throw, no unlink) when distinct colors meet the floor", async () => {
		const deps = makeDeps(); // healthy default loadRaw = 256 distinct
		const entry = makeEntry({ name: "ok-shot" });

		await expect(captureEntry(entry, deps)).resolves.toBeUndefined();
		expect(deps.unlink).not.toHaveBeenCalled();
	});

	it("honors a per-entry minDistinctColors floor above the global default", async () => {
		const deps = makeDeps();
		// 256 distinct (default mock) clears the global default (50) but must
		// fail an 800 floor — the calibrated ribbon-icon case.
		const entry = makeEntry({
			name: "ribbon-icon",
			minDistinctColors: 800,
		});

		await expect(captureEntry(entry, deps)).rejects.toThrow(/800/);
		expect(deps.unlink).toHaveBeenCalledWith(
			path.join(imagesDir, "ribbon-icon.webp"),
		);
	});

	it("measures the final output file AFTER postProcess (loadRaw on the output path, post-shadow)", async () => {
		const postProcess = vi.fn().mockResolvedValue(undefined);
		const deps = makeDeps({ postProcess });
		const entry = makeEntry({ name: "shot" });
		const outPath = path.join(imagesDir, "shot.webp");

		await captureEntry(entry, deps);

		expect(deps.loadRaw).toHaveBeenCalledWith(outPath);
		// The guard reads the post-shadow webp, so loadRaw must run after the
		// postProcess shadow pass (the calibration was measured post-shadow).
		const loadOrder = (deps.loadRaw as ReturnType<typeof vi.fn>).mock
			.invocationCallOrder[0];
		const ppOrder = postProcess.mock.invocationCallOrder[0];
		expect(loadOrder).toBeGreaterThan(ppOrder);
	});

	it("guards screen-mode (popover) captures too", async () => {
		const deps = makeDeps();
		(deps.loadRaw as ReturnType<typeof vi.fn>).mockResolvedValue({
			data: Buffer.from([0, 0, 0, 255, 0, 0, 0, 255]),
			channels: 4,
		});
		const entry = makeEntry({
			name: "mode-selection",
			captureMode: "screen",
			crop: { x: 0, y: 0, width: 100, height: 50 },
			width: 100,
			height: 50,
		});

		await expect(captureEntry(entry, deps)).rejects.toThrow(
			/distinct color|content guard|below the floor/i,
		);
		expect(deps.unlink).toHaveBeenCalledWith(
			path.join(imagesDir, "mode-selection.webp"),
		);
	});
});

describe("captureEntry — mustShow assertion (rubric P2)", () => {
	it("throws when the mustShow element is not in the DOM (window mode)", async () => {
		const cdp = makeMockCdp();
		cdp.getElementBounds = vi
			.fn()
			.mockRejectedValue(new Error("not found"));
		const deps = makeDeps({
			cdp: cdp as unknown as OrchestratorDeps["cdp"],
		});
		const entry = makeEntry({ mustShow: ".agent-client-tab-state-icon" });
		await expect(captureEntry(entry, deps)).rejects.toThrow(
			/mustShow assert.*not found/,
		);
	});

	it("throws when the mustShow element is outside the crop region", async () => {
		const cdp = makeMockCdp();
		// Default entry crop is {0,0,1600,1200}; place the element far outside.
		cdp.getElementBounds = vi
			.fn()
			.mockResolvedValue({ x: 5000, y: 5000, width: 10, height: 10 });
		const deps = makeDeps({
			cdp: cdp as unknown as OrchestratorDeps["cdp"],
		});
		const entry = makeEntry({ mustShow: ".agent-client-tab-state-icon" });
		await expect(captureEntry(entry, deps)).rejects.toThrow(
			/outside the crop region/,
		);
	});

	it("passes when the mustShow element is inside the crop region", async () => {
		const cdp = makeMockCdp();
		cdp.getElementBounds = vi
			.fn()
			.mockResolvedValue({ x: 10, y: 10, width: 50, height: 50 });
		const deps = makeDeps({
			cdp: cdp as unknown as OrchestratorDeps["cdp"],
		});
		const entry = makeEntry({ mustShow: ".agent-client-tab-state-icon" });
		await expect(captureEntry(entry, deps)).resolves.toBeUndefined();
		expect(cdp.getElementBounds).toHaveBeenCalledWith(
			".agent-client-tab-state-icon",
		);
	});

	it("skips the assert for screen-mode entries (popover not in DOM)", async () => {
		const cdp = makeMockCdp();
		// Would fail the assert if it ran — proves screen mode skips it.
		cdp.getElementBounds = vi
			.fn()
			.mockRejectedValue(new Error("not found"));
		const deps = makeDeps({
			cdp: cdp as unknown as OrchestratorDeps["cdp"],
		});
		const entry = makeEntry({
			mustShow: ".agent-client-tab-state-icon",
			captureMode: "screen",
			crop: { x: 0, y: 0, width: 800, height: 600 },
		});
		await expect(captureEntry(entry, deps)).resolves.toBeUndefined();
		expect(cdp.getElementBounds).not.toHaveBeenCalledWith(
			".agent-client-tab-state-icon",
		);
	});
});

describe("captureEntry — legibility floor (rubric P5)", () => {
	it("throws when a static crop would upscale (source < target)", async () => {
		const deps = makeDeps({ devicePixelRatio: 2 });
		// crop 100×100 @ dpr2 = 200×200 source; target 800×600 → 0.25× upscale.
		const entry = makeEntry({
			name: "tiny-crop",
			width: 800,
			height: 600,
			crop: { x: 0, y: 0, width: 100, height: 100 },
		});

		await expect(captureEntry(entry, deps)).rejects.toThrow(/legibility/i);
		// It throws before encoding the output, so the content guard never runs.
		expect(deps.unlink).not.toHaveBeenCalled();
	});

	it("passes when the static crop source meets/exceeds the target (downscale)", async () => {
		const deps = makeDeps({ devicePixelRatio: 2 });
		// crop 800×600 @ dpr2 = 1600×1200 source; target 800×600 → 2× downscale.
		const entry = makeEntry({
			name: "ample-crop",
			width: 800,
			height: 600,
			crop: { x: 0, y: 0, width: 800, height: 600 },
		});

		await expect(captureEntry(entry, deps)).resolves.toBeUndefined();
	});

	it("honors a tighter per-entry minLegibilityScale (hero retina headroom)", async () => {
		const deps = makeDeps({ devicePixelRatio: 2 });
		// crop 600×450 @ dpr2 = 1200×900 source; target 800×600 → 1.5× — clears
		// the default floor (1) but must fail a 2.0 per-entry floor.
		const entry = makeEntry({
			name: "needs-retina",
			width: 800,
			height: 600,
			crop: { x: 0, y: 0, width: 600, height: 450 },
			minLegibilityScale: 2,
		});

		await expect(captureEntry(entry, deps)).rejects.toThrow(/legibility/i);
	});

	it("skips the floor for cropSelector entries (native size, no resize)", async () => {
		const deps = makeDeps({ devicePixelRatio: 2 });
		// A tiny selector region would "upscale" if resized — but cropSelector
		// entries emit at native captured size and never resize, so the floor
		// must not fire.
		(
			deps.cdp.getElementBounds as ReturnType<typeof vi.fn>
		).mockResolvedValue({
			x: 0,
			y: 0,
			width: 20,
			height: 20,
		});
		const entry = makeEntry({
			name: "selector-shot",
			width: 800,
			height: 600,
			cropSelector: ".tiny",
		});

		await expect(captureEntry(entry, deps)).resolves.toBeUndefined();
	});
});

describe("captureEntry — cleanliness assert (rubric P7)", () => {
	function cdpWithProbe(probe: { selectors: string[]; text: string[] }) {
		const cdp = makeMockCdp();
		cdp.evaluate = vi
			.fn()
			.mockImplementation((expr: string) =>
				typeof expr === "string" &&
				expr.includes("__cleanliness_probe__")
					? Promise.resolve(probe)
					: Promise.resolve(undefined),
			);
		return cdp;
	}

	it("throws when a forbidden element is visible (error overlay), before capture", async () => {
		const cdp = cdpWithProbe({
			selectors: [".agent-client-error-overlay"],
			text: [],
		});
		const deps = makeDeps({
			cdp: cdp as unknown as OrchestratorDeps["cdp"],
		});
		const entry = makeEntry({ name: "dirty-error" });

		await expect(captureEntry(entry, deps)).rejects.toThrow(/cleanliness/i);
		// fails before the capture (no wasted screenshot) and before the guard
		expect(cdp.screenshot).not.toHaveBeenCalled();
		expect(deps.unlink).not.toHaveBeenCalled();
	});

	it("throws when a forbidden internal-name string is present (leak guard)", async () => {
		const cdp = cdpWithProbe({ selectors: [], text: ["Auto-SA"] });
		const deps = makeDeps({
			cdp: cdp as unknown as OrchestratorDeps["cdp"],
		});
		const entry = makeEntry({ name: "leaky" });

		await expect(captureEntry(entry, deps)).rejects.toThrow(
			/cleanliness|forbidden text/i,
		);
		expect(cdp.screenshot).not.toHaveBeenCalled();
	});

	it("runs the probe and captures when the frame is clean", async () => {
		const cdp = cdpWithProbe({ selectors: [], text: [] });
		const deps = makeDeps({
			cdp: cdp as unknown as OrchestratorDeps["cdp"],
		});
		const entry = makeEntry({ name: "clean" });

		await expect(captureEntry(entry, deps)).resolves.toBeUndefined();
		const exprs = (cdp.evaluate as ReturnType<typeof vi.fn>).mock.calls.map(
			(c: unknown[]) => c[0] as string,
		);
		expect(exprs.some((e) => e.includes("__cleanliness_probe__"))).toBe(
			true,
		);
		expect(cdp.screenshot).toHaveBeenCalledTimes(1);
	});

	it("runs the cleanliness probe for screen-mode entries too", async () => {
		const cdp = cdpWithProbe({
			selectors: [".agent-client-tab-error"],
			text: [],
		});
		const deps = makeDeps({
			cdp: cdp as unknown as OrchestratorDeps["cdp"],
		});
		const entry = makeEntry({
			name: "screen-dirty",
			captureMode: "screen",
			crop: { x: 0, y: 0, width: 100, height: 50 },
			width: 100,
			height: 50,
		});

		await expect(captureEntry(entry, deps)).rejects.toThrow(/cleanliness/i);
		expect(cdp.screenCaptureRegion).not.toHaveBeenCalled();
	});
});

describe("captureEntry — settings / native select (switch-default-agent)", () => {
	it("opens the settings tab when initialState.openSettings is set", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: { openSettings: "agent-console" },
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(
			evals.some(
				(e) =>
					e.includes("app.setting.open()") &&
					e.includes('openTabById("agent-console")'),
			),
		).toBe(true);
	});

	it("opens the native select via focusWindow then openNativeSelect, before screen capture", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			captureMode: "screen",
			initialState: {
				openSettings: "agent-console",
				openNativeSelect: ".vertical-tab-content select",
			},
		});

		await captureEntry(entry, deps);

		expect(deps.cdp.focusWindow).toHaveBeenCalled();
		expect(deps.cdp.openNativeSelect).toHaveBeenCalledWith(
			".vertical-tab-content select",
		);
		const focusOrder = (deps.cdp.focusWindow as ReturnType<typeof vi.fn>)
			.mock.invocationCallOrder[0];
		const openOrder = (
			deps.cdp.openNativeSelect as ReturnType<typeof vi.fn>
		).mock.invocationCallOrder[0];
		const capOrder = (
			deps.cdp.screenCaptureRegion as ReturnType<typeof vi.fn>
		).mock.invocationCallOrder[0];
		// focus must precede the showPicker open, which must precede the capture.
		expect(focusOrder).toBeLessThan(openOrder);
		expect(openOrder).toBeLessThan(capOrder);
	});

	it("does not idle-wait on the loading indicator for a no-prompt screen-mode settings shot", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			captureMode: "screen",
			initialState: {
				openSettings: "agent-console",
				openNativeSelect: ".vertical-tab-content select",
			},
		});

		await captureEntry(entry, deps);

		// With no prompt there is no chat panel / loading indicator; the I09
		// idle-wait must be skipped or it would hang to timeout.
		const waitCalls = (
			deps.cdp.waitForElement as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(waitCalls.some((sel) => sel.includes("loading-indicator"))).toBe(
			false,
		);
		expect(deps.cdp.screenCaptureRegion).toHaveBeenCalledTimes(1);
	});
});

describe("captureEntry — awaitSelector (paused-state shots, e.g. edit permission card)", () => {
	it("waits for awaitSelector (active-panel scoped) and SKIPS the two-phase completion wait (window mode)", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			promptFile: "editing.txt",
			awaitSelector: ".agent-client-message-permission-request",
		});

		await captureEntry(entry, deps);

		const waitMock = deps.cdp.waitForElement as ReturnType<typeof vi.fn>;
		const calls = waitMock.mock.calls.map(
			(cc: unknown[]) => cc[0] as string,
		);
		// Waits for the awaited element (the subject of the shot).
		expect(
			calls.some((s) =>
				s.includes(".agent-client-message-permission-request"),
			),
		).toBe(true);
		// The turn pauses at the permission card and never completes, so the
		// two-phase wait (assistant element + indicator-hidden) must be SKIPPED
		// — the indicator-hidden wait would hang on a paused turn.
		expect(
			calls.some((s) => s.includes("agent-client-message-assistant")),
		).toBe(false);
		expect(
			calls.some((s) =>
				s.includes(
					"agent-client-loading-indicator.agent-client-hidden",
				),
			),
		).toBe(false);
	});

	it("scrolls the awaited element into view (not transcript-to-top) before capture", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			promptFile: "editing.txt",
			awaitSelector: ".agent-client-message-permission-request",
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((cc: unknown[]) => cc[0] as string);
		// The paused-state subject is at the transcript bottom — scrollIntoView
		// it, never scrollTop = 0 (which would push it off-screen).
		expect(
			evals.some(
				(e) =>
					e.includes("scrollIntoView") &&
					e.includes(".agent-client-message-permission-request"),
			),
		).toBe(true);
		expect(evals.some((e) => e.includes("scrollTop = 0"))).toBe(false);
	});
});

describe("captureEntry — agentId override + execCommand draft", () => {
	it("sets defaultAgentId to the entry agentId BEFORE opening the session", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			agentId: "gemini-cli",
			initialState: { clickRibbon: true },
		});
		await captureEntry(entry, deps);
		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const setIdx = evals.findIndex(
			(e) => e.includes("defaultAgentId") && e.includes("gemini-cli"),
		);
		const execMock = deps.cdp.executeCommand as ReturnType<typeof vi.fn>;
		const openIdx = execMock.mock.calls.findIndex((c: unknown[]) =>
			(c[0] as string).includes("open-chat-view"),
		);
		expect(setIdx).toBeGreaterThanOrEqual(0);
		expect(openIdx).toBeGreaterThanOrEqual(0);
		// the agent must be set before the session opens, else the new session
		// connects with the wrong (default) agent.
		expect(evalMock.mock.invocationCallOrder[setIdx]).toBeLessThan(
			execMock.mock.invocationCallOrder[openIdx],
		);
	});

	it("types draftMessage via execCommand insertText (so input-driven menus like slash open)", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ draftMessage: "/" });
		await captureEntry(entry, deps);
		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		// The native-setter+input path does NOT fire React onChange’s slash/mention
		// filter; execCommand insertText delivers a real InputEvent that does.
		expect(
			evals.some(
				(e) => e.includes("execCommand") && e.includes("insertText"),
			),
		).toBe(true);
	});
});

describe("captureEntry — animation (v2)", () => {
	// A sharp mock whose raw decode yields 256 distinct RGB colors, so the
	// per-frame content guard passes; `.png().toBuffer()` returns frame bytes.
	function makeHealthySharp() {
		const healthyRaw = {
			data: Buffer.from(
				Array.from({ length: 256 * 3 }, (_, k) =>
					k % 3 === 0 ? Math.floor(k / 3) : 0,
				),
			),
			info: { width: 16, height: 16, channels: 3 },
		};
		const instance = {
			extract: vi.fn().mockReturnThis(),
			resize: vi.fn().mockReturnThis(),
			extend: vi.fn().mockReturnThis(),
			raw: vi.fn().mockReturnThis(),
			png: vi.fn().mockReturnThis(),
			webp: vi.fn().mockReturnThis(),
			toFile: vi.fn().mockResolvedValue(undefined),
			metadata: vi.fn().mockResolvedValue({ width: 1400, height: 760 }),
			toBuffer: vi
				.fn()
				.mockImplementation((opts?: { resolveWithObject?: boolean }) =>
					opts?.resolveWithObject
						? Promise.resolve(healthyRaw)
						: Promise.resolve(Buffer.from("framepng")),
				),
		};
		return vi.fn().mockReturnValue(instance);
	}

	function animEntry(overrides: Partial<ManifestEntry> = {}): ManifestEntry {
		return makeEntry({
			name: "temporary-disable",
			width: 400,
			height: 300,
			crop: { x: 0, y: 0, width: 800, height: 600 },
			initialState: { openNote: undefined, clickRibbon: true },
			animation: {
				fps: 4,
				maxBytes: 2_000_000,
				frames: [
					{ holdMs: 600 },
					{
						actions: [{ type: "click", selector: ".x-remove" }],
						holdMs: 600,
					},
					{
						actions: [
							{
								type: "click",
								selector: ".grab",
								waitFor: ".pill",
							},
						],
						holdMs: 600,
					},
				],
			},
			...overrides,
		});
	}

	it("captures one frame per spec frame and encodes to <name>.gif", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		await captureEntry(animEntry(), deps);

		// 2 screenshots per frame: a discarded warm-up shot (flushes the
		// one-behind dev:screenshot buffer) + the real capture. 3 frames → 6.
		expect(deps.cdp.screenshot).toHaveBeenCalledTimes(6);
		expect(deps.encodeGif).toHaveBeenCalledTimes(1);
		const opts = (deps.encodeGif as ReturnType<typeof vi.fn>).mock
			.calls[0][0];
		expect(opts.frames.length).toBe(3);
		expect(opts.fps).toBe(4);
		expect(String(opts.outPath).endsWith("temporary-disable.gif")).toBe(
			true,
		);
	});

	it("drives click actions via clickElement and honors waitFor", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		await captureEntry(animEntry(), deps);

		expect(deps.cdp.clickElement).toHaveBeenCalledWith(".x-remove");
		expect(deps.cdp.clickElement).toHaveBeenCalledWith(".grab");
		expect(deps.cdp.waitForElement).toHaveBeenCalledWith(
			".pill",
			expect.any(Number),
		);
	});

	it("draft types via execCommand insertText; wait polls for a selector", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		const entry = animEntry({
			animation: {
				fps: 4,
				maxBytes: 2_000_000,
				frames: [
					{
						actions: [
							{ type: "draft", text: "What changed here?" },
						],
						holdMs: 400,
					},
					{
						actions: [{ type: "wait", selector: ".ready" }],
						holdMs: 400,
					},
				],
			},
		});
		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(evals.some((e) => e.includes("execCommand"))).toBe(true);
		expect(deps.cdp.waitForElement).toHaveBeenCalledWith(
			".ready",
			expect.any(Number),
		);
	});

	it("rejects a blank/degraded frame via the per-frame content guard (no encode)", async () => {
		// Default makeDeps sharp returns a 1-color raw decode — below the floor.
		const deps = makeDeps();
		await expect(captureEntry(animEntry(), deps)).rejects.toThrow(
			/content guard/,
		);
		expect(deps.encodeGif).not.toHaveBeenCalled();
	});

	// --- Hero GIF: cycle the active tab (activateTab) + restore + chrome ---

	it("activateTab reads the tab ids and activates the indexed tab", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) =>
				typeof expr === "string" && expr.includes("tabManagerRef.tabs")
					? Promise.resolve(JSON.stringify(["t0", "t1", "t2"]))
					: Promise.resolve(undefined),
		);
		const entry = animEntry({
			animation: {
				fps: 4,
				maxBytes: 2_000_000,
				frames: [
					{ holdMs: 400 },
					{
						actions: [{ type: "activateTab", index: 2 }],
						holdMs: 400,
					},
				],
			},
		});
		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(evals.some((e) => e.includes("tabManagerRef.tabs"))).toBe(true);
		expect(
			evals.some((e) => e.includes("setActiveTab") && e.includes("t2")),
		).toBe(true);
	});

	it("clamps an out-of-range activateTab index to the last tab", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) =>
				typeof expr === "string" && expr.includes("tabManagerRef.tabs")
					? Promise.resolve(JSON.stringify(["t0", "t1"]))
					: Promise.resolve(undefined),
		);
		const entry = animEntry({
			animation: {
				fps: 4,
				maxBytes: 2_000_000,
				frames: [
					{
						actions: [{ type: "activateTab", index: 9 }],
						holdMs: 400,
					},
				],
			},
		});
		await captureEntry(entry, deps);
		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(
			evals.some((e) => e.includes("setActiveTab") && e.includes("t1")),
		).toBe(true);
	});

	it("runs restoreSessions on the animation path (opens session history per title)", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				if (typeof expr !== "string") return Promise.resolve(undefined);
				if (
					expr.includes("session-history") ||
					expr.includes("restore")
				)
					return Promise.resolve(true);
				if (expr.includes("tabManagerRef.tabs"))
					return Promise.resolve(JSON.stringify(["t0", "t1"]));
				return Promise.resolve(undefined);
			},
		);
		const entry = animEntry({
			initialState: {
				clickRibbon: true,
				restoreSessions: { titles: ["Japan trip", "Launch check"] },
			},
			animation: {
				fps: 4,
				maxBytes: 2_000_000,
				frames: [{ holdMs: 400 }],
			},
		});
		await captureEntry(entry, deps);

		const cmds = (
			deps.cdp.executeCommand as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(
			cmds.filter((c) => c === "agent-console:open-session-history")
				.length,
		).toBeGreaterThanOrEqual(2);
	});

	it("opens every note in openNotes on the animation path", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		const entry = animEntry({
			initialState: {
				clickRibbon: true,
				openNotes: ["Weekly review.md", "Reading list.base"],
			},
			animation: {
				fps: 4,
				maxBytes: 2_000_000,
				frames: [{ holdMs: 400 }],
			},
		});
		await captureEntry(entry, deps);
		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(evals.some((e) => e.includes("Weekly review.md"))).toBe(true);
		expect(evals.some((e) => e.includes("Reading list.base"))).toBe(true);
	});

	it("chrome-frames each animation frame when frame.chrome is macos", async () => {
		const chromeFrame = vi
			.fn()
			.mockResolvedValue(Buffer.from("framed-frame"));
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
			chromeFrame,
		});
		const entry = animEntry({
			frame: { chrome: "macos", chromeHeight: 28 },
			animation: {
				fps: 4,
				maxBytes: 2_000_000,
				frames: [{ holdMs: 400 }, { holdMs: 400 }],
			},
		});
		await captureEntry(entry, deps);
		expect(chromeFrame).toHaveBeenCalledTimes(2);
		const opts = (deps.encodeGif as ReturnType<typeof vi.fn>).mock
			.calls[0][0];
		expect(opts.frames.length).toBe(2);
	});

	it("does NOT chrome-frame when the entry has no frame config", async () => {
		const chromeFrame = vi.fn();
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
			chromeFrame,
		});
		await captureEntry(animEntry(), deps);
		expect(chromeFrame).not.toHaveBeenCalled();
	});

	it("dismisses transient .notice toasts before each animation frame", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		await captureEntry(animEntry(), deps);
		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(
			evals.some(
				(e) =>
					e.includes('querySelectorAll(".notice")') &&
					e.includes("remove"),
			),
		).toBe(true);
	});

	it("fails an animation frame when a forbidden element is visible (cleanliness guard)", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) =>
				typeof expr === "string" &&
				expr.includes("__cleanliness_probe__")
					? Promise.resolve({ selectors: [".notice"], text: [] })
					: Promise.resolve(undefined),
		);
		await expect(captureEntry(animEntry(), deps)).rejects.toThrow(
			/cleanliness assert/,
		);
		expect(deps.encodeGif).not.toHaveBeenCalled();
	});

	// --- Per-frame content wait (fixes the "one hold late" tab-cycle bug) ---

	it("waits on the active panel's content (awaitText) before capturing a frame", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		// The active-panel content probe is stale (false) for the first two
		// polls, then the target text appears — modeling the async transcript
		// re-render after a tab switch. The frame must not be captured until the
		// probe returns true.
		let contentPolls = 0;
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				if (typeof expr !== "string") return Promise.resolve(undefined);
				if (expr.includes("tabManagerRef.tabs"))
					return Promise.resolve(JSON.stringify(["t0", "t1", "t2"]));
				// The awaitText probe reads the active panel's textContent for
				// the target phrase.
				if (
					expr.includes("agent-client-tab-panel") &&
					expr.includes("textContent") &&
					expr.includes("Newsletter body")
				) {
					contentPolls += 1;
					return Promise.resolve(contentPolls >= 3);
				}
				return Promise.resolve(undefined);
			},
		);
		const entry = animEntry({
			animation: {
				fps: 4,
				maxBytes: 2_000_000,
				frames: [
					{
						actions: [{ type: "activateTab", index: 2 }],
						awaitText: "Newsletter body",
						holdMs: 400,
					},
				],
			},
		});
		await captureEntry(entry, deps);
		// It polled through the stale states (≥ 2 misses) before the hit — proof
		// the capture waited on content, not a fixed settle.
		expect(contentPolls).toBeGreaterThanOrEqual(3);
		// 2 shots for the single frame: warm-up (discarded) + real capture.
		expect(deps.cdp.screenshot).toHaveBeenCalledTimes(2);
	});

	it("throws when a frame's awaitText never appears in the active panel", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				if (typeof expr !== "string") return Promise.resolve(undefined);
				if (expr.includes("tabManagerRef.tabs"))
					return Promise.resolve(JSON.stringify(["t0", "t1"]));
				if (
					expr.includes("agent-client-tab-panel") &&
					expr.includes("textContent")
				)
					return Promise.resolve(false); // never appears
				return Promise.resolve(undefined);
			},
		);
		const entry = animEntry({
			animation: {
				fps: 4,
				maxBytes: 2_000_000,
				frames: [
					{
						actions: [{ type: "activateTab", index: 1 }],
						awaitText: "never-renders",
						holdMs: 400,
					},
				],
			},
			// Tighten the wait so the test doesn't sit on the 120s default.
		});
		vi.useFakeTimers();
		const p = captureEntry(entry, deps);
		const assertion = expect(p).rejects.toThrow(/waitForActivePanelText/);
		await vi.runAllTimersAsync();
		await assertion;
		vi.useRealTimers();
		expect(deps.encodeGif).not.toHaveBeenCalled();
	});

	it("waits on a frame's awaitSelector inside the active panel before capture", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) =>
				typeof expr === "string" && expr.includes("tabManagerRef.tabs")
					? Promise.resolve(JSON.stringify(["t0", "t1"]))
					: Promise.resolve(undefined),
		);
		const entry = animEntry({
			animation: {
				fps: 4,
				maxBytes: 2_000_000,
				frames: [
					{
						actions: [{ type: "activateTab", index: 1 }],
						awaitSelector: ".mermaid svg",
						holdMs: 400,
					},
				],
			},
		});
		await captureEntry(entry, deps);
		expect(deps.cdp.waitForElement).toHaveBeenCalledWith(
			expect.stringContaining(".mermaid svg"),
			expect.any(Number),
		);
		// Scoped to the visible panel, not a global selector.
		expect(deps.cdp.waitForElement).toHaveBeenCalledWith(
			expect.stringContaining("agent-client-tab-panel"),
			expect.any(Number),
		);
	});

	it("resolves the animation crop from cropSelector when present (honors selector framing)", async () => {
		const deps = makeDeps({
			sharp: makeHealthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) =>
				typeof expr === "string" && expr.includes("tabManagerRef.tabs")
					? Promise.resolve(JSON.stringify(["t0", "t1", "t2"]))
					: Promise.resolve(undefined),
		);
		const entry = animEntry({
			cropSelector:
				'.workspace-leaf-content[data-type="agent-console-chat-view"]',
			cropPadding: 0,
			animation: {
				fps: 4,
				maxBytes: 2_000_000,
				frames: [
					{
						actions: [{ type: "activateTab", index: 0 }],
						holdMs: 400,
					},
				],
			},
		});
		await captureEntry(entry, deps);
		expect(deps.cdp.getElementBounds).toHaveBeenCalledWith(
			'.workspace-leaf-content[data-type="agent-console-chat-view"]',
		);
	});
});

describe("captureEntry — layout overrides (collapseLeftSidebar / rightSplitWidth)", () => {
	it("collapses the left sidebar and forces the right-split width when set", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: { clickRibbon: true },
			collapseLeftSidebar: true,
			rightSplitWidth: 680,
		});
		await captureEntry(entry, deps);
		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(evals.some((e) => e.includes("leftSplit.collapse"))).toBe(true);
		expect(
			evals.some(
				(e) => e.includes("mod-right-split") && e.includes("680px"),
			),
		).toBe(true);
	});

	it("skips layout overrides when the knobs are unset", async () => {
		const deps = makeDeps();
		const entry = makeEntry({ initialState: { clickRibbon: true } });
		await captureEntry(entry, deps);
		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(evals.some((e) => e.includes("leftSplit.collapse"))).toBe(false);
		expect(evals.some((e) => e.includes("mod-right-split"))).toBe(false);
	});
});

describe("framing (Decision 11)", () => {
	it("a framed entry calls frameImage instead of the flat postProcess shadow", async () => {
		const postProcess = vi.fn().mockResolvedValue(undefined);
		const frameImage = vi.fn().mockResolvedValue(undefined);
		const deps = makeDeps({ postProcess, frameImage });

		await captureEntry(makeEntry({ frame: true, placement: "hero" }), deps);

		expect(frameImage).toHaveBeenCalledTimes(1);
		// frameImage receives the output path + the resolved hero config.
		const [outPath, cfg] = frameImage.mock.calls[0];
		expect(outPath).toBe(
			path.join(
				"/fake/repo",
				"docs",
				"public",
				"images",
				"test-shot.webp",
			),
		);
		expect(cfg.chrome).toBe("macos");
		expect(postProcess).not.toHaveBeenCalled();
	});

	it("an unframed entry calls postProcess, not frameImage", async () => {
		const postProcess = vi.fn().mockResolvedValue(undefined);
		const frameImage = vi.fn().mockResolvedValue(undefined);
		const deps = makeDeps({ postProcess, frameImage });

		await captureEntry(makeEntry(), deps);

		expect(postProcess).toHaveBeenCalledTimes(1);
		expect(frameImage).not.toHaveBeenCalled();
	});
});

describe("captureEntry — v1.3.0 driving primitives", () => {
	it("forceConnectingHold rewrites the default agent's command to a never-completing process (queue-next-message)", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: { clickRibbon: true, forceConnectingHold: true },
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		// The hold rewrites the matched agent's command so its ACP handshake
		// never completes — a sent message stays in the locked composer.
		const holdCall = evals.find(
			(e) => e.includes('a.command = "sleep"') && e.includes('"86400"'),
		);
		expect(holdCall).toBeDefined();
		// It must run before the panel opens so the first tab connects to the
		// hung command.
		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const execMock = deps.cdp.executeCommand as ReturnType<typeof vi.fn>;
		const holdIdx = evals.findIndex((e) =>
			e.includes('a.command = "sleep"'),
		);
		const openIdx = execMock.mock.calls.findIndex((c: unknown[]) =>
			(c[0] as string).includes("open-chat-view"),
		);
		expect(evalMock.mock.invocationCallOrder[holdIdx]).toBeLessThan(
			execMock.mock.invocationCallOrder[openIdx],
		);
	});

	it("forceMcpAuthNotice injects sample oauth_request events into mcpAuthManager", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: { openNote: "Welcome.md", forceMcpAuthNotice: true },
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		// A primary + one queued server go through the real manager path
		// (handleEvent -> reduceMcpAuth -> refreshNotice) so the notice renders
		// with its queue line.
		const inject = evals.find(
			(e) =>
				e.includes("mcpAuthManager") &&
				e.includes('kind: "oauth_request"') &&
				e.includes('serverName: "Google Drive"') &&
				e.includes('serverName: "GitHub"'),
		);
		expect(inject).toBeDefined();
		// It must run AFTER the 4b-ter stray-notice sweep so the forced notice
		// survives.
		const sweepIdx = evals.findIndex((e) =>
			e.includes('querySelectorAll(".notice")'),
		);
		const injectIdx = evals.findIndex(
			(e) => e.includes("mcpAuthManager") && e.includes("oauth_request"),
		);
		expect(sweepIdx).toBeGreaterThanOrEqual(0);
		expect(injectIdx).toBeGreaterThan(sweepIdx);
	});

	// S4 shot: the failure notice renders only from a Kiro V3 status snapshot
	// on the tab's own viewId, so the drive injects one through the real
	// manager path and opens Details for the reasons.
	it("forceMcpFailures injects a failed-server status snapshot for the active tab and opens Details", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: {
				clickRibbon: true,
				forceMcpFailures: [
					{ name: "github", message: "spawn npx ENOENT" },
					{ name: "jira", message: "timed out after 30s" },
				],
			},
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		const inject = evals.find(
			(e) =>
				e.includes("mcpAuthManager") &&
				e.includes('"status_snapshot"') &&
				e.includes("tabManagerRef.activeTabId"),
		);
		expect(inject).toBeDefined();
		expect(inject).toContain('"github"');
		expect(inject).toContain('"spawn npx ENOENT"');
		expect(inject).toContain('"failed"');
		const openIdx = evals.findIndex(
			(e) =>
				e.includes(".agent-client-mcp-failure-notice details") &&
				e.includes("open = true"),
		);
		expect(openIdx).toBeGreaterThan(evals.indexOf(inject!));
	});

	// #323 shot: a tab opened by an obsidian://agent-console link. The drive
	// goes through the plugin's own URI handler, so the banner and staged
	// prompt come from the real code path.
	it("fireQuickPromptUri calls the plugin's URI handler with the given params", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: {
				clickRibbon: true,
				fireQuickPromptUri: {
					prompt: "draft-a-reply",
					selection: "Can we move the sync to Thursday?",
				},
			},
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		const fire = evals.find((e) => e.includes("handleQuickPromptUri("));
		expect(fire).toBeDefined();
		expect(fire).toContain('"prompt":"draft-a-reply"');
		expect(fire).toContain('"selection":"Can we move the sync to Thursday?"');
	});

	it("fireQuickPromptUri waits for awaitSelector after the link opens its tab, so a connecting tab isn't captured", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			awaitSelector: ".agent-client-toolbar-dropdown-label",
			initialState: { clickRibbon: true, fireQuickPromptUri: { prompt: "draft-a-reply" } },
		});
		await captureEntry(entry, deps);
		const evals = (deps.cdp.evaluate as ReturnType<typeof vi.fn>).mock.invocationCallOrder;
		const fireIdx = (deps.cdp.evaluate as ReturnType<typeof vi.fn>).mock.calls.findIndex((c: unknown[]) =>
			String(c[0]).includes("handleQuickPromptUri("),
		);
		const waits = (deps.cdp.waitForElement as ReturnType<typeof vi.fn>).mock;
		const waitIdx = waits.calls.findIndex((c: unknown[]) => String(c[0]).endsWith(" .agent-client-toolbar-dropdown-label"));
		expect(waitIdx).toBeGreaterThanOrEqual(0);
		expect(waits.invocationCallOrder[waitIdx]).toBeGreaterThan(evals[fireIdx]);
	});

	it("disableNativeMenus turns native menus off so a Menu renders as a DOM .menu", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: { clickRibbon: true, disableNativeMenus: true },
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(
			evals.some((e) => e.includes('setConfig("nativeMenus", false)')),
		).toBe(true);
	});

	it("clickSequence clicks each step via clickWithCoords and waits for its waitFor", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: {
				clickRibbon: true,
				clickSequence: [
					{ selector: ".step-one", waitFor: ".after-one" },
					{ selector: ".step-two", waitFor: ".after-two" },
				],
			},
		});

		await captureEntry(entry, deps);

		// Multi-click drive uses clickWithCoords (focus-independent), not
		// clickElement, for each step.
		expect(deps.cdp.clickWithCoords).toHaveBeenCalledWith(".step-one");
		expect(deps.cdp.clickWithCoords).toHaveBeenCalledWith(".step-two");
		const waits = (
			deps.cdp.waitForElement as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(waits).toContain(".after-one");
		expect(waits).toContain(".after-two");
	});

	it("clickSequence falls back to a settle (no wait) when a step omits waitFor", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: {
				clickRibbon: true,
				clickSequence: [{ selector: ".only-step" }],
			},
		});

		await captureEntry(entry, deps);

		expect(deps.cdp.clickWithCoords).toHaveBeenCalledWith(".only-step");
		// Each step waits for its own selector to exist before clicking; with
		// no waitFor it then just settles (no second selector wait), so the
		// step selector is waited on exactly once.
		const waits = (
			deps.cdp.waitForElement as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(waits.filter((w) => w === ".only-step")).toHaveLength(1);
	});

	it("typeQuerySelector aims the typed query at a non-palette input", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: {
				openSettings: "agent-console",
				typeQuery: "docs",
				typeQuerySelector: ".agent-client-session-history-search-input",
			},
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		const typeCall = evals.find(
			(e) =>
				e.includes(".agent-client-session-history-search-input") &&
				e.includes("docs") &&
				e.includes("dispatchEvent"),
		);
		expect(typeCall).toBeDefined();
	});

	it("typeQuery defaults to the command-palette .prompt-input when no typeQuerySelector is given", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: {
				runCommands: ["command-palette:open"],
				typeQuery: "Agent Console",
			},
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(
			evals.some(
				(e) =>
					e.includes(".prompt-input") && e.includes("Agent Console"),
			),
		).toBe(true);
	});

	it("collapseSelectors collapses the targeted <details> accordions (open=false)", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: {
				openSettings: "agent-console",
				collapseSelectors: [".agent-client-agent-section"],
			},
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		const collapseCall = evals.find(
			(e) =>
				e.includes("d.open = false") &&
				e.includes(".agent-client-agent-section"),
		);
		expect(collapseCall).toBeDefined();
	});

	it("scrollToSettingText expands + scrolls the named setting/section into view", async () => {
		const deps = makeDeps();
		const entry = makeEntry({
			initialState: {
				openSettings: "agent-console",
				scrollToSettingText: "Default working directory",
			},
		});

		await captureEntry(entry, deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		const scrollCall = evals.find(
			(e) =>
				e.includes("Default working directory") &&
				e.includes("scrollIntoView") &&
				e.includes(".vertical-tab-content"),
		);
		expect(scrollCall).toBeDefined();
	});

	it("forceCloseConfirm invokes the live view's close handler then waits for the .modal (confirm-close-multiple-tabs)", async () => {
		const deps = makeDeps();
		// forceTabStates only seeds tabs when the view exposes tabs[0]; mock
		// those reads (as the tab-status-dropdown test does) so addTab runs.
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				if (expr.includes("tabs[0].agentId"))
					return Promise.resolve("claude-code-acp");
				if (expr.includes("tabs[0].tabId"))
					return Promise.resolve("tab-initial");
				if (expr.includes(FORCED_TAB_STATES_READ))
					return Promise.resolve(JSON.stringify({ id0: "ready", id1: "ready" }));
				if (expr.includes("tabs.map"))
					return Promise.resolve(JSON.stringify(["id0", "id1"]));
				return Promise.resolve(undefined);
			},
		);
		const entry = makeEntry({
			initialState: {
				clickRibbon: true,
				forceTabStates: [
					{ label: "Draft the launch post", state: "ready" },
					{ label: "Summarize meeting notes", state: "ready" },
				],
				forceCloseConfirm: true,
			},
		});

		await captureEntry(entry, deps);

		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		// The modal is reachable only via the panel's private close handler;
		// the driver calls it on the live view.
		const closeIdx = evals.findIndex((e) =>
			e.includes("v.handleCloseRequest()"),
		);
		expect(closeIdx).toBeGreaterThanOrEqual(0);
		// It must then wait for the modal to render before capturing.
		const waits = (
			deps.cdp.waitForElement as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(waits).toContain(".modal");
		// The close handler runs AFTER forceTabStates has seeded the tabs, so
		// the real tab count gates the real modal.
		const seedIdx = evals.findIndex((e) => e.includes("addTab("));
		expect(seedIdx).toBeGreaterThanOrEqual(0);
		expect(evalMock.mock.invocationCallOrder[seedIdx]).toBeLessThan(
			evalMock.mock.invocationCallOrder[closeIdx],
		);
	}, 15000);
});

describe("captureEntry — forceBulkCloseConfirm (confirm-bulk-close)", () => {
	const seedMocks = (opened: boolean) => (expr: string) => {
		if (expr.includes("tabs[0].agentId"))
			return Promise.resolve("claude-code-acp");
		if (expr.includes("tabs[0].tabId")) return Promise.resolve("tab-initial");
		if (expr.includes(FORCED_TAB_STATES_READ))
			return Promise.resolve(JSON.stringify({ id0: "ready", id1: "ready", id2: "ready" }));
		if (expr.includes("tabs.map"))
			return Promise.resolve(JSON.stringify(["id0", "id1", "id2"]));
		if (expr.includes("v.confirmBulkClose(")) return Promise.resolve(opened);
		return Promise.resolve(undefined);
	};
	const entry = () =>
		makeEntry({
			initialState: {
				clickRibbon: true,
				forceTabStates: [
					{ label: "A", state: "ready" },
					{ label: "B", state: "ready" },
					{ label: "C", state: "ready" },
				],
				forceBulkCloseConfirm: true,
			},
		});

	it("opens the live view's bulk-close confirm after seeding, waits for the .modal, and tears it down", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			seedMocks(true),
		);

		await captureEntry(entry(), deps);

		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const orders = evalMock.mock.invocationCallOrder;
		const openIdx = evals.findIndex((e) => e.includes("v.confirmBulkClose("));
		expect(openIdx).toBeGreaterThanOrEqual(0);
		expect(evals[openIdx]).toContain('kind: "others"');
		const seedIdx = evals.findIndex((e) => e.includes("addTab("));
		expect(seedIdx).toBeGreaterThanOrEqual(0);
		expect(orders[seedIdx]).toBeLessThan(orders[openIdx]);
		const waits = (
			deps.cdp.waitForElement as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(waits).toContain(".modal");
		const shotOrder = (deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock
			.invocationCallOrder[0];
		const teardown = evals
			.map((e, i) =>
				e.includes(".modal-container") && e.includes(".modal-close-button")
					? orders[i]
					: -1,
			)
			.filter((o) => o > shotOrder);
		expect(teardown.length).toBeGreaterThanOrEqual(1);
	}, 15000);

	it("fails the entry when the view can't open the confirm (fewer than 3 tabs)", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			seedMocks(false),
		);

		await expect(captureEntry(entry(), deps)).rejects.toThrow(
			/forceBulkCloseConfirm needs the panel open with 3\+ tabs/,
		);
		expect(deps.cdp.screenshot).not.toHaveBeenCalled();
	}, 15000);
});

describe("captureEntry — modal hygiene (leftover-modal leak fix)", () => {
	const MODAL_CLOSE = (e: string) =>
		e.includes(".modal-container") && e.includes(".modal-close-button");

	// A DOM .menu opened by an earlier shot (tab-status-dropdown with native
	// menus off) is app state that survives the plugin reload, and it was
	// captured over the next shot's update pill.
	it("closes any leftover DOM menu at the start of every capture", async () => {
		const deps = makeDeps();

		await captureEntry(makeEntry(), deps);

		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const menuIdx = evals.findIndex(
			(e) =>
				e.includes('querySelectorAll(".menu")') && e.includes(".remove()"),
		);
		expect(menuIdx).toBeGreaterThanOrEqual(0);
		const shotOrder = (deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock
			.invocationCallOrder[0];
		expect(evalMock.mock.invocationCallOrder[menuIdx]).toBeLessThan(shotOrder);
	});

	it("dismisses any leftover modal at the start of every capture", async () => {
		const deps = makeDeps();
		const entry = makeEntry();

		await captureEntry(entry, deps);

		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const dismissIdx = evals.findIndex(MODAL_CLOSE);
		// A leftover app modal (e.g. confirm-close) survives the setup.sh plugin
		// reload, so each capture clears stray modals before driving state.
		expect(dismissIdx).toBeGreaterThanOrEqual(0);
		// The clear must run before the screenshot so the shot is never overlapped.
		const shotOrder = (deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock
			.invocationCallOrder[0];
		expect(evalMock.mock.invocationCallOrder[dismissIdx]).toBeLessThan(
			shotOrder,
		);
	});

	it("tears down the forceCloseConfirm modal after capture so it can't linger in studio", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				if (expr.includes("tabs[0].agentId"))
					return Promise.resolve("claude-code-acp");
				if (expr.includes("tabs[0].tabId"))
					return Promise.resolve("tab-initial");
				if (expr.includes(FORCED_TAB_STATES_READ))
					return Promise.resolve(JSON.stringify({ id0: "ready", id1: "ready" }));
				if (expr.includes("tabs.map"))
					return Promise.resolve(JSON.stringify(["id0", "id1"]));
				return Promise.resolve(undefined);
			},
		);
		const entry = makeEntry({
			initialState: {
				clickRibbon: true,
				forceTabStates: [
					{ label: "A", state: "ready" },
					{ label: "B", state: "ready" },
				],
				forceCloseConfirm: true,
			},
		});

		await captureEntry(entry, deps);

		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const orders = evalMock.mock.invocationCallOrder;
		const shotOrder = (deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock
			.invocationCallOrder[0];
		// Two modal-close evaluates: the start-of-capture dismiss (before the
		// shot) and the finally teardown (after it).
		const closeOrders = evals
			.map((e, i) => (MODAL_CLOSE(e) ? orders[i] : -1))
			.filter((o) => o >= 0);
		expect(closeOrders.length).toBeGreaterThanOrEqual(2);
		// At least one teardown runs AFTER the capture (the finally).
		expect(closeOrders.some((o) => o > shotOrder)).toBe(true);
	}, 15000);
});

describe("captureEntry — settings-window mode (I187 durable CDP capture)", () => {
	function makeSettingsDeps() {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				// activeDocument waits (mustShow / clickSequence waitFor)
				if (expr.startsWith("!!activeDocument.querySelector")) {
					return Promise.resolve(true);
				}
				// clickSequence step against activeDocument
				if (
					expr.includes("activeDocument.querySelector") &&
					expr.includes("el.click()")
				) {
					return Promise.resolve(true);
				}
				// geometry + cropSelector bounds read
				if (expr.includes("getBoundingClientRect")) {
					return Promise.resolve({
						dpr: 1,
						rects: [{ x: 225, y: 30, width: 675, height: 670 }],
					});
				}
				return Promise.resolve(undefined);
			},
		);
		return deps;
	}

	function makeSettingsEntry(overrides: Partial<ManifestEntry> = {}) {
		return makeEntry({
			name: "settings-root-declarative",
			captureMode: "settings-window",
			cropSelector: ".vertical-tab-content",
			cropPadding: 16,
			mustShow: ".setting-item.mod-navigable.tappable",
			initialState: { openSettings: "agent-console" },
			...overrides,
		});
	}

	it("captures via cdp.captureSettingsWindow — never screencapture or dev:screenshot", async () => {
		const deps = makeSettingsDeps();

		await captureEntry(makeSettingsEntry(), deps);

		expect(deps.cdp.captureSettingsWindow).toHaveBeenCalledTimes(1);
		expect(deps.cdp.screenCaptureRegion).not.toHaveBeenCalled();
		expect(deps.cdp.screenshot).not.toHaveBeenCalled();
	});

	it("crops the CDP capture to the cropSelector rect (dpr-scaled, padded)", async () => {
		const deps = makeSettingsDeps();

		await captureEntry(makeSettingsEntry(), deps);

		// rect {225,30,675,670} + padding 16 at dpr 1 → extract {209,14,707,702}
		// (mock sharp metadata is 1400x760, so no clamping applies).
		const sharpInstance = (
			deps.sharp as unknown as ReturnType<typeof vi.fn>
		).mock.results[0].value;
		expect(sharpInstance.extract).toHaveBeenCalledWith({
			left: 209,
			top: 14,
			width: 707,
			height: 702,
		});
	});

	it("does NOT raise the settings window to front (z-order independence)", async () => {
		const deps = makeSettingsDeps();

		await captureEntry(makeSettingsEntry(), deps);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		// The interim path focused app.setting.win before screencapture; the
		// CDP path must not — background capture is the whole point.
		expect(evals.some((e) => e.includes("app.setting.win"))).toBe(false);
		expect(deps.cdp.setWindowAlwaysOnTop).not.toHaveBeenCalled();
	});

	it("closes the settings window even when the capture fails", async () => {
		const deps = makeSettingsDeps();
		(
			deps.cdp.captureSettingsWindow as ReturnType<typeof vi.fn>
		).mockRejectedValueOnce(new Error("capture boom"));

		await expect(
			captureEntry(makeSettingsEntry(), deps),
		).rejects.toThrow(/capture boom/);

		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(evals.some((e) => e.includes("app.setting.close"))).toBe(true);
	});

	it("opens settings via the hidden-open path — never a visible app.setting.open evaluate", async () => {
		const deps = makeSettingsDeps();

		await captureEntry(makeSettingsEntry(), deps);

		// Open must route through openSettingsHidden (keeps the window off-screen
		// for the shot) — not a raw evaluate that shows+focuses the window.
		expect(deps.cdp.openSettingsHidden).toHaveBeenCalledWith("agent-console", { width: 1200, height: 900, dpr: 2 });
		const evals = (
			deps.cdp.evaluate as ReturnType<typeof vi.fn>
		).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(evals.some((e) => e.includes("app.setting.open()"))).toBe(false);
		// And the hidden-open must precede the capture.
		const openOrder = (
			deps.cdp.openSettingsHidden as ReturnType<typeof vi.fn>
		).mock.invocationCallOrder[0];
		const capOrder = (
			deps.cdp.captureSettingsWindow as ReturnType<typeof vi.fn>
		).mock.invocationCallOrder[0];
		expect(openOrder).toBeLessThan(capOrder);
	});

	// A settings group below the fold is only in the capture if the drive
	// scrolls it into the settings window's viewport first (the window
	// capture is the viewport, not the scrolled-away content).
	it("scrolls the scrollToSettingText group to the top of the settings window before capture", async () => {
		const deps = makeSettingsDeps();

		await captureEntry(
			makeSettingsEntry({
				name: "settings-max-saved-chats",
				initialState: {
					openSettings: "agent-console",
					scrollToSettingText: "Max saved chats",
				},
			}),
			deps,
		);

		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const calls = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const scrollIdx = calls.findIndex(
			(e) =>
				e.includes("activeDocument") &&
				e.includes('"Max saved chats"') &&
				e.includes("scrollIntoView"),
		);
		expect(scrollIdx).toBeGreaterThanOrEqual(0);
		expect(calls[scrollIdx]).toContain('block: "start"');
		const scrollOrder = evalMock.mock.invocationCallOrder[scrollIdx];
		const capOrder = (
			deps.cdp.captureSettingsWindow as ReturnType<typeof vi.fn>
		).mock.invocationCallOrder[0];
		expect(scrollOrder).toBeLessThan(capOrder);
	});
});

// I205 — the chat view type was renamed to "agent-console-chat-view" in #205
// (I157). Every view lookup the orchestrator sends to Obsidian must use the
// CURRENT type; the legacy "agent-client-chat-view" matches no leaf, so
// forceTabStates / forceCloseConfirm / leaf detach silently no-op.
describe("I205 — orchestrator targets the current chat view type", () => {
	it("sends view lookups with VIEW_TYPE_CHAT, never the legacy type", async () => {
		const { VIEW_TYPE_CHAT } = await import("../../../../src/ui/chat-view-type");
		const deps = makeDeps();
		const entry = {
			name: "tab-status-dropdown",
			width: 100,
			height: 50,
			crop: { x: 0, y: 0, width: 100, height: 50 },
			initialState: {
				clickRibbon: true,
				forceTabStates: [{ label: "A", state: "ready" as const }],
				forceCloseConfirm: true,
			},
		};
		await captureEntry(entry, deps).catch(() => undefined);
		const sent = (deps.cdp.evaluate as ReturnType<typeof vi.fn>).mock.calls
			.map((c) => String(c[0]))
			.join("\n");
		expect(sent).toContain(VIEW_TYPE_CHAT);
		expect(sent).not.toContain('"agent-client-chat-view"');
	});
});

describe("captureEntry — agentOverride (kiro-v3-header-fallback)", () => {
	const OVERRIDE = {
		id: "kiro-cli",
		engine: "v3" as const,
		args: ["acp", "--agent", "screenshot-missing-agent"],
	};

	it("rewrites the matched agent's engine and args before the panel opens", async () => {
		const deps = makeDeps();
		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		evalMock.mockImplementation((expr: string) =>
			Promise.resolve(
				typeof expr === "string" && expr.includes("screenshot-missing-agent")
					? true
					: undefined,
			),
		);
		const entry = makeEntry({
			initialState: { clickRibbon: true, agentOverride: OVERRIDE },
		});

		await captureEntry(entry, deps);

		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const idx = evals.findIndex((e) => e.includes("screenshot-missing-agent"));
		expect(idx).toBeGreaterThanOrEqual(0);
		const expr = evals[idx];
		// The override carries the exact values, JSON-encoded, for the named agent.
		expect(expr).toContain(JSON.stringify(OVERRIDE.id));
		expect(expr).toContain(JSON.stringify(OVERRIDE.args));
		expect(expr).toContain(JSON.stringify(OVERRIDE.engine));
		// Before the panel opens, so the first tab launches with the override.
		const execMock = deps.cdp.executeCommand as ReturnType<typeof vi.fn>;
		const openIdx = execMock.mock.calls.findIndex((c: unknown[]) =>
			(c[0] as string).includes("open-chat-view"),
		);
		expect(openIdx).toBeGreaterThanOrEqual(0);
		expect(evalMock.mock.invocationCallOrder[idx]).toBeLessThan(
			execMock.mock.invocationCallOrder[openIdx],
		);
	});

	it("fails the shot when no agent has the override's id", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) =>
				Promise.resolve(
					typeof expr === "string" && expr.includes("screenshot-missing-agent")
						? false
						: undefined,
				),
		);
		const entry = makeEntry({
			initialState: { clickRibbon: true, agentOverride: OVERRIDE },
		});
		await expect(captureEntry(entry, deps)).rejects.toThrow(
			/agentOverride.*kiro-cli/,
		);
	});
});

// The fixtures vault now defaults to vertical tabs (smoke tests), but most
// committed shots show the top tab bar. Every capture path applies a per-entry
// settings patch, with tabDisplay "horizontal" unless the entry says
// otherwise, and puts the prior values back afterwards.
describe("captureEntry — per-entry plugin settings on every capture path", () => {
	const APPLY = (e: string) =>
		e.includes("settingsService.updateSettings") && e.includes("const prior");
	const RESTORE = (e: string) =>
		e.includes("settingsService.updateSettings") && !e.includes("const prior");

	function healthySharp() {
		const raw = {
			data: Buffer.from(
				Array.from({ length: 256 * 3 }, (_, k) =>
					k % 3 === 0 ? Math.floor(k / 3) : 0,
				),
			),
			info: { width: 16, height: 16, channels: 3 },
		};
		const instance = {
			extract: vi.fn().mockReturnThis(),
			resize: vi.fn().mockReturnThis(),
			extend: vi.fn().mockReturnThis(),
			raw: vi.fn().mockReturnThis(),
			png: vi.fn().mockReturnThis(),
			webp: vi.fn().mockReturnThis(),
			toFile: vi.fn().mockResolvedValue(undefined),
			metadata: vi.fn().mockResolvedValue({ width: 1400, height: 760 }),
			toBuffer: vi
				.fn()
				.mockImplementation((opts?: { resolveWithObject?: boolean }) =>
					opts?.resolveWithObject
						? Promise.resolve(raw)
						: Promise.resolve(Buffer.from("framepng")),
				),
		};
		return vi.fn().mockReturnValue(instance);
	}

	// The apply call returns the vault's prior values, which the restore
	// writes back – the fixtures vault itself is on vertical tabs.
	function returnPrior(deps: OrchestratorDeps) {
		const evalMock = deps.cdp.evaluate as Mock<
			(expr: string) => Promise<unknown>
		>;
		const base = evalMock.getMockImplementation();
		evalMock.mockImplementation((expr: string) =>
			APPLY(expr)
				? Promise.resolve({ tabDisplay: "vertical" })
				: base
					? base(expr)
					: Promise.resolve(undefined),
		);
	}

	function evalCalls(deps: OrchestratorDeps): string[] {
		return (deps.cdp.evaluate as ReturnType<typeof vi.fn>).mock.calls.map(
			(c: unknown[]) => c[0] as string,
		);
	}

	function evalOrder(deps: OrchestratorDeps, idx: number): number {
		return (deps.cdp.evaluate as ReturnType<typeof vi.fn>).mock
			.invocationCallOrder[idx];
	}

	it("applies tabDisplay horizontal to an entry that sets no tabDisplay, then restores it", async () => {
		const deps = makeDeps();
		returnPrior(deps);

		await captureEntry(makeEntry({ initialState: { clickRibbon: true } }), deps);

		const evals = evalCalls(deps);
		const applyIdx = evals.findIndex(APPLY);
		expect(applyIdx).toBeGreaterThanOrEqual(0);
		expect(evals[applyIdx]).toContain('"tabDisplay":"horizontal"');
		const shotOrder = (deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock
			.invocationCallOrder[0];
		expect(evalOrder(deps, applyIdx)).toBeLessThan(shotOrder);
		const restoreIdx = evals.findIndex(RESTORE);
		expect(restoreIdx).toBeGreaterThan(applyIdx);
		expect(evals[restoreIdx]).toContain('"tabDisplay":"vertical"');
	});

	it("keeps an entry's own tabDisplay instead of the horizontal baseline", async () => {
		const deps = makeDeps();

		await captureEntry(
			makeEntry({
				initialState: {
					clickRibbon: true,
					pluginSettings: { tabDisplay: "vertical", tabRailWidth: 32 },
				},
			}),
			deps,
		);

		const apply = evalCalls(deps).find(APPLY);
		expect(apply).toContain('"tabDisplay":"vertical"');
		expect(apply).toContain('"tabRailWidth":32');
		expect(apply).not.toContain('"horizontal"');
	});

	it("applies pluginSettings on the animation path before the first frame, and restores them", async () => {
		const deps = makeDeps({
			sharp: healthySharp() as unknown as OrchestratorDeps["sharp"],
		});
		returnPrior(deps);

		await captureEntry(
			makeEntry({
				name: "multi-session-animated",
				width: 400,
				height: 300,
				crop: { x: 0, y: 0, width: 800, height: 600 },
				initialState: {
					clickRibbon: true,
					pluginSettings: { tabDisplay: "vertical", tabRailWidth: 32 },
				},
				animation: { fps: 4, maxBytes: 2_000_000, frames: [{ holdMs: 500 }] },
			}),
			deps,
		);

		const evals = evalCalls(deps);
		const applyIdx = evals.findIndex(APPLY);
		expect(applyIdx).toBeGreaterThanOrEqual(0);
		expect(evals[applyIdx]).toContain('"tabDisplay":"vertical"');
		const firstFrame = (deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock
			.invocationCallOrder[0];
		expect(firstFrame).toBeDefined();
		expect(evalOrder(deps, applyIdx)).toBeLessThan(firstFrame);
		expect(evals.findIndex(RESTORE)).toBeGreaterThan(applyIdx);
	});

	it("applies the horizontal baseline on the settings-window path before the capture", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation(
			(expr: string) => {
				if (expr.startsWith("!!activeDocument.querySelector")) {
					return Promise.resolve(true);
				}
				if (expr.includes("getBoundingClientRect")) {
					return Promise.resolve({
						dpr: 1,
						rects: [{ x: 225, y: 30, width: 675, height: 670 }],
					});
				}
				return Promise.resolve(undefined);
			},
		);
		returnPrior(deps);

		await captureEntry(
			makeEntry({
				name: "settings-max-saved-chats",
				captureMode: "settings-window",
				cropSelector: ".vertical-tab-content",
				initialState: { openSettings: "agent-console" },
			}),
			deps,
		);

		const evals = evalCalls(deps);
		const applyIdx = evals.findIndex(APPLY);
		expect(applyIdx).toBeGreaterThanOrEqual(0);
		expect(evals[applyIdx]).toContain('"tabDisplay":"horizontal"');
		const capOrder = (
			deps.cdp.captureSettingsWindow as ReturnType<typeof vi.fn>
		).mock.invocationCallOrder[0];
		expect(evalOrder(deps, applyIdx)).toBeLessThan(capOrder);
		expect(evals.findIndex(RESTORE)).toBeGreaterThan(applyIdx);
	});
});

// A hover shot (attach-button, export) leaves Obsidian's `.tooltip` node in
// document.body. It is app-level DOM, so it survives the setup.sh plugin
// reload and was captured over the next composer shots ("Attach files" next
// to the paperclip in sending-messages, queue-next-message, ...). Every capture
// path clears it before driving state; a shot that wants a tooltip makes its
// own afterward (hoverSelector).
describe("captureEntry — leftover tooltip (hover leak fix)", () => {
	const TOOLTIP_CLEAR = (e: string) =>
		e.includes('querySelectorAll(".tooltip")') && e.includes(".remove()");

	function healthySharp() {
		const raw = {
			data: Buffer.from(
				Array.from({ length: 256 * 3 }, (_, k) =>
					k % 3 === 0 ? Math.floor(k / 3) : 0,
				),
			),
			info: { width: 16, height: 16, channels: 3 },
		};
		const instance = {
			extract: vi.fn().mockReturnThis(),
			resize: vi.fn().mockReturnThis(),
			extend: vi.fn().mockReturnThis(),
			raw: vi.fn().mockReturnThis(),
			png: vi.fn().mockReturnThis(),
			webp: vi.fn().mockReturnThis(),
			toFile: vi.fn().mockResolvedValue(undefined),
			metadata: vi.fn().mockResolvedValue({ width: 1400, height: 760 }),
			toBuffer: vi
				.fn()
				.mockImplementation((opts?: { resolveWithObject?: boolean }) =>
					opts?.resolveWithObject
						? Promise.resolve(raw)
						: Promise.resolve(Buffer.from("framepng")),
				),
		};
		return vi.fn().mockReturnValue(instance);
	}

	function clearRunsBeforeFirstShot(deps: OrchestratorDeps): void {
		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const clearIdx = evals.findIndex(TOOLTIP_CLEAR);
		expect(clearIdx).toBeGreaterThanOrEqual(0);
		const firstShot = (deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock
			.invocationCallOrder[0];
		expect(firstShot).toBeDefined();
		expect(evalMock.mock.invocationCallOrder[clearIdx]).toBeLessThan(firstShot);
	}

	it("clears a leftover tooltip before a still capture", async () => {
		const deps = makeDeps();

		await captureEntry(makeEntry({ initialState: { clickRibbon: true } }), deps);

		clearRunsBeforeFirstShot(deps);
	});

	it("clears a leftover tooltip before the first frame of an animation", async () => {
		const deps = makeDeps({
			sharp: healthySharp() as unknown as OrchestratorDeps["sharp"],
		});

		await captureEntry(
			makeEntry({
				name: "mention-context",
				width: 400,
				height: 300,
				crop: { x: 0, y: 0, width: 800, height: 600 },
				initialState: { clickRibbon: true },
				animation: { fps: 4, maxBytes: 2_000_000, frames: [{ holdMs: 500 }] },
			}),
			deps,
		);

		clearRunsBeforeFirstShot(deps);
	});

	it("clears the leftover tooltip before hovering, so a hover shot keeps its own", async () => {
		const deps = makeDeps();

		await captureEntry(
			makeEntry({
				initialState: {
					clickRibbon: true,
					hoverSelector: ".agent-client-attach-button",
				},
			}),
			deps,
		);

		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const clearIdx = evals.findIndex(TOOLTIP_CLEAR);
		expect(clearIdx).toBeGreaterThanOrEqual(0);
		const hoverOrder = (deps.cdp.hoverElement as ReturnType<typeof vi.fn>).mock
			.invocationCallOrder[0];
		expect(hoverOrder).toBeDefined();
		expect(evalMock.mock.invocationCallOrder[clearIdx]).toBeLessThan(hoverOrder);
	});
});

describe("captureEntry — agent config does not leak into later entries", () => {
	// A tiny fake page: expressions that touch plugin settings run for real
	// against this object; anything else (DOM work) resolves undefined.
	function makeSettingsPage() {
		const settings: Record<string, unknown> = {
			defaultAgentId: "claude-code-acp",
			claude: { id: "claude-code-acp", command: "claude-agent-acp", args: [] as string[] },
			codex: { id: "codex-acp", command: "codex-acp", args: [] as string[] },
			gemini: { id: "gemini-cli", command: "gemini", args: ["--experimental-acp"] },
			kiro: { id: "kiro-cli", command: "kiro-cli", args: ["acp"], engine: "default" },
			customAgents: [] as unknown[],
		};
		const app = {
			plugins: { plugins: { "agent-console": { settings, settingsService: { updateSettings: (p: Record<string, unknown>) => { Object.assign(settings, p); return Promise.resolve(); } } } } },
			vault: { setConfig: () => {} },
			workspace: { openLinkText: () => {} },
		};
		const evaluate = vi.fn((expr: string) => {
			try {
				// eslint-disable-next-line @typescript-eslint/no-implied-eval
				const doc = { querySelectorAll: () => [], querySelector: () => null };
				return Promise.resolve(new Function("app", "document", "activeDocument", `return (${expr});`)(app, doc, doc) as unknown);
			} catch {
				return Promise.resolve(undefined);
			}
		});
		return { settings, evaluate };
	}

	it("restores the default agent's command after a forceConnectingHold entry", async () => {
		const page = makeSettingsPage();
		const deps = makeDeps();
		(deps.cdp as unknown as { evaluate: unknown }).evaluate = page.evaluate;
		await captureEntry(makeEntry({ initialState: { clickRibbon: true, forceConnectingHold: true } }), deps).catch(() => {});
		expect((page.settings.claude as { command: string }).command).toBe("claude-agent-acp");
		expect((page.settings.claude as { args: string[] }).args).toEqual([]);
	});

	it("restores defaultAgentId and overridden args after agentId/agentOverride entries, even when the capture throws", async () => {
		const page = makeSettingsPage();
		const deps = makeDeps();
		(deps.cdp as unknown as { evaluate: unknown }).evaluate = page.evaluate;
		(deps.cdp.screenshot as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("boom"));
		await expect(
			captureEntry(makeEntry({ agentId: "gemini-cli", initialState: { clickRibbon: true, agentOverride: { id: "kiro-cli", args: ["acp", "--agent", "x"], engine: "v3" } } }), deps),
		).rejects.toThrow();
		expect(page.settings.defaultAgentId).toBe("claude-code-acp");
		expect((page.settings.kiro as { args: string[]; engine: string }).args).toEqual(["acp"]);
		expect((page.settings.kiro as { engine: string }).engine).toBe("default");
	});
});

describe("captureAll — legacy skip list (PR 2c)", () => {
	it("skips the entries re-authored for the isolated driver, without touching the page", async () => {
		const deps = makeDeps();
		const entries = [
			makeEntry({ name: "plain" }),
			makeEntry({ name: "menu", captureMode: "screen" }),
			makeEntry({ name: "hero", captureMode: "screen-window" }),
			makeEntry({ name: "native", captureMode: "screen", initialState: { openSettings: "agent-console", openNativeSelect: "select" } }),
		];
		const results = await captureAll(entries, deps, { skip: legacySkipReason });
		expect(results.map((r) => [r.name, r.success, Boolean(r.skipped)])).toEqual([
			["plain", true, false],
			["menu", true, true],
			["hero", true, true],
			["native", true, true],
		]);
		expect(results[1].skipped).toMatch(/isolated driver/);
		expect(deps.cdp.screenshot).toHaveBeenCalledTimes(1);
	});

	it("keeps window, settings-window and openSettings entries on the legacy driver", () => {
		expect(legacySkipReason(makeEntry({}))).toBeUndefined();
		expect(legacySkipReason(makeEntry({ captureMode: "settings-window" }))).toBeUndefined();
		expect(legacySkipReason(makeEntry({ initialState: { openSettings: "agent-console" } }))).toBeUndefined();
	});
});

describe("captureEntry — stray settings window (isolated dialog cluster)", () => {
	// On a fresh isolated launch Obsidian opens a settings window after the
	// vault-trust click. While it is open, activeWindow/activeDocument point at
	// it, so every Modal, prompt and Notice an entry opens mounts there, off the
	// captured page (the command palette, agent picker and history modal all
	// "never opened" in the first isolated run).
	const CLOSE = (e: string) => e.includes("app.setting.close()") && e.includes("activeDocument");
	const ON_MAIN = (e: string) => e.includes("activeDocument === document") && !e.includes("app.setting.close()");
	const MODAL_CLOSE = (e: string) => e.includes(".modal-container") && e.includes(".modal-close-button");

	it("closes a stray settings window before clearing modals and capturing", async () => {
		const deps = makeDeps();
		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		evalMock.mockImplementation((e: string) =>
			Promise.resolve(CLOSE(e) ? "Settings - studio - Obsidian 1.14.5" : ON_MAIN(e) ? true : undefined),
		);

		await captureEntry(makeEntry(), deps);

		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const closeIdx = evals.findIndex(CLOSE);
		expect(closeIdx).toBeGreaterThanOrEqual(0);
		expect(closeIdx).toBeLessThan(evals.findIndex(MODAL_CLOSE));
		expect(evals.some(ON_MAIN)).toBe(true);
		const shotOrder = (deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
		expect(evalMock.mock.invocationCallOrder[closeIdx]).toBeLessThan(shotOrder);
	});

	it("fails the entry, naming the window, when the main page never becomes active", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((e: string) =>
			Promise.resolve(CLOSE(e) ? "Untitled - popout" : ON_MAIN(e) ? false : undefined),
		);

		await expect(captureEntry(makeEntry(), deps)).rejects.toThrow(/another window is active \("Untitled - popout"\)/);
		expect(deps.cdp.screenshot).not.toHaveBeenCalled();
	});

	it("doesn't wait when the main page is already active", async () => {
		const deps = makeDeps();
		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		evalMock.mockImplementation((e: string) => Promise.resolve(CLOSE(e) ? "main" : undefined));

		await captureEntry(makeEntry(), deps);

		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		expect(evals.some(CLOSE)).toBe(true);
		expect(evals.some(ON_MAIN)).toBe(false);
	});
});

describe("captureAll — progress callback", () => {
	it("reports each entry it captures, in order, and none it skips", async () => {
		const deps = makeDeps();
		const seen: string[] = [];
		await captureAll(
			[makeEntry({ name: "a" }), makeEntry({ name: "b", captureMode: "screen" }), makeEntry({ name: "c" })],
			deps,
			{ skip: legacySkipReason, onEntry: (e, i, n) => seen.push(`${e.name} ${i}/${n}`) },
		);
		expect(seen).toEqual(["a 1/2", "c 2/2"]);
	});
});

describe("whatsNew: \"latest\" (version-independent What's-new card)", () => {
	const hl = (version: string) => ({ id: `h${version}`, version, titleKey: "t", bodyKey: "b" }) as never;

	it("picks the newest registry release and the release before it", () => {
		expect(whatsNewCaptureVersions([hl("2.5.0"), hl("2.7.0"), hl("2.6.1"), hl("2.7.0")])).toEqual({ current: "2.7.0", lastSeen: "2.6.1" });
	});
	it("falls back to the previous minor, or patch, when the registry has one release", () => {
		expect(whatsNewCaptureVersions([hl("2.5.0")])).toEqual({ current: "2.5.0", lastSeen: "2.4.0" });
		expect(whatsNewCaptureVersions([hl("2.5.3")])).toEqual({ current: "2.5.3", lastSeen: "2.5.2" });
		expect(whatsNewCaptureVersions([hl("3.0.0")])).toEqual({ current: "3.0.0", lastSeen: "2.0.0" });
	});
	it("throws on an empty registry", () => {
		expect(() => whatsNewCaptureVersions([])).toThrow(/registry/);
	});

	function makePluginPage() {
		const plugin = {
			manifest: { version: "2.4.0" },
			settings: { lastSeenVersion: "2.4.0" } as Record<string, unknown>,
			settingsService: { updateSettings: (p: Record<string, unknown>) => { Object.assign(plugin.settings, p); return Promise.resolve(); } },
		};
		const app = {
			plugins: { plugins: { "agent-console": plugin } },
			vault: { setConfig: () => {} },
			workspace: { openLinkText: () => {}, detachLeavesOfType: () => {} },
		};
		const evaluate = vi.fn((expr: string) => {
			try {
				// eslint-disable-next-line @typescript-eslint/no-implied-eval
				const doc = { querySelectorAll: () => [], querySelector: () => null, body: { classList: { add() {}, remove() {} } } };
				return Promise.resolve(new Function("app", "document", "activeDocument", `return (${expr});`)(app, doc, doc) as unknown);
			} catch {
				return Promise.resolve(undefined);
			}
		});
		return { plugin, evaluate };
	}

	it("runs the plugin as the newest release with lastSeen one release back while it captures, then restores both", async () => {
		const page = makePluginPage();
		const deps = makeDeps({ whatsNewHighlights: [hl("2.5.0"), hl("2.6.0")] });
		(deps.cdp as unknown as { evaluate: unknown }).evaluate = page.evaluate;
		let atShot: unknown;
		(deps.cdp.screenshot as ReturnType<typeof vi.fn>).mockImplementation(() => {
			atShot = { version: page.plugin.manifest.version, lastSeen: page.plugin.settings.lastSeenVersion };
			return Promise.resolve();
		});
		await captureEntry(makeEntry({ initialState: { whatsNew: "latest", clickRibbon: true } }), deps);
		expect(atShot).toEqual({ version: "2.6.0", lastSeen: "2.5.0" });
		expect(page.plugin.manifest.version).toBe("2.4.0");
		expect(page.plugin.settings.lastSeenVersion).toBe("2.4.0");
	});

	it("restores the real version even when the capture throws", async () => {
		const page = makePluginPage();
		const deps = makeDeps({ whatsNewHighlights: [hl("2.6.0")] });
		(deps.cdp as unknown as { evaluate: unknown }).evaluate = page.evaluate;
		(deps.cdp.screenshot as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("boom"));
		await expect(captureEntry(makeEntry({ initialState: { whatsNew: "latest" } }), deps)).rejects.toThrow();
		expect(page.plugin.manifest.version).toBe("2.4.0");
		expect(page.plugin.settings.lastSeenVersion).toBe("2.4.0");
	});
});

describe("captureEntry — per-entry settings snapshot awaits the page", () => {
	it("asks CDP to await the async snapshot and restore, so the prior values come back as values", async () => {
		const deps = makeDeps();
		await captureEntry(makeEntry({ initialState: { pluginSettings: { tabRailWidth: 32 } } }), deps);
		const calls = (deps.cdp.evaluate as ReturnType<typeof vi.fn>).mock.calls as [string, { awaitPromise?: boolean }?][];
		const settingsCalls = calls.filter(([e]) => e.includes("settingsService.updateSettings"));
		expect(settingsCalls.length).toBeGreaterThanOrEqual(1);
		for (const [, opts] of settingsCalls) expect(opts?.awaitPromise).toBe(true);
	});
});

describe("captureEntry — layout overrides don't leak into later entries", () => {
	function makeLayoutPage() {
		const rs = { style: { width: "492px" } };
		const leftSplit = { collapsed: false, collapse() { this.collapsed = true; }, expand() { this.collapsed = false; } };
		const app = {
			plugins: { plugins: { "agent-console": { settings: {}, manifest: { version: "2.4.0" }, settingsService: { updateSettings: () => Promise.resolve() } } } },
			vault: { setConfig: () => {} },
			workspace: { leftSplit, openLinkText: () => {}, detachLeavesOfType: () => {} },
		};
		const doc = { querySelectorAll: () => [], querySelector: (s: string) => (s.includes("mod-right-split") ? rs : null), body: { classList: { add() {}, remove() {} } } };
		const evaluate = vi.fn((expr: string) => {
			try {
				// eslint-disable-next-line @typescript-eslint/no-implied-eval
				return Promise.resolve(new Function("app", "document", "activeDocument", `return (${expr});`)(app, doc, doc) as unknown);
			} catch {
				return Promise.resolve(undefined);
			}
		});
		return { rs, leftSplit, evaluate };
	}

	it("puts the right split width and left sidebar back after the entry", async () => {
		const page = makeLayoutPage();
		const deps = makeDeps();
		(deps.cdp as unknown as { evaluate: unknown }).evaluate = page.evaluate;
		let atShot: unknown;
		(deps.cdp.screenshot as ReturnType<typeof vi.fn>).mockImplementation(() => {
			atShot = { width: page.rs.style.width, collapsed: page.leftSplit.collapsed };
			return Promise.resolve();
		});
		await captureEntry(makeEntry({ rightSplitWidth: 560, collapseLeftSidebar: true, initialState: { clickRibbon: true } }), deps);
		expect(atShot).toEqual({ width: "560px", collapsed: true });
		expect(page.rs.style.width).toBe("492px");
		expect(page.leftSplit.collapsed).toBe(false);
	});
});

describe("captureEntry — forceGettingStarted doesn't leak into later entries", () => {
	it("stubs the raw first-run probes for the shot and puts them back after, even when the capture throws", async () => {
		// Mirrors the plugin: the facts store calls the probe methods at probe
		// time, so detectAgents() reads whatever the instance holds then.
		class FakePlugin {
			settings: Record<string, unknown> = { defaultAgentId: "claude-code-acp" };
			manifest = { version: "2.4.0" };
			clears = 0;
			settingsService = { updateSettings: (p: Record<string, unknown>) => { Object.assign(this.settings, p); return Promise.resolve(); } };
			probeInstalledAgents(): Promise<Set<string>> {
				return Promise.resolve(new Set(["claude-code-acp"]));
			}
			probeCliOnly(): Promise<Set<string>> {
				return Promise.resolve(new Set(["codex-acp"]));
			}
			probeNode(): Promise<boolean> {
				return Promise.resolve(false);
			}
			probePathMissing(): Promise<Map<string, unknown>> {
				return Promise.resolve(new Map([["gemini-cli", {}]]));
			}
			clearAgentDetectionCache(): void {
				this.clears++;
			}
			detectAgents(): Promise<Set<string>> {
				return this.probeInstalledAgents();
			}
		}
		const plugin = new FakePlugin();
		const app = { plugins: { plugins: { "agent-console": plugin } }, vault: { setConfig: () => {} }, workspace: { openLinkText: () => {}, detachLeavesOfType: () => {} } };
		const doc = { querySelectorAll: () => [], querySelector: () => null, body: { classList: { add() {}, remove() {} } } };
		const deps = makeDeps();
		(deps.cdp as unknown as { evaluate: unknown }).evaluate = vi.fn((expr: string) => {
			try {
				// eslint-disable-next-line @typescript-eslint/no-implied-eval
				return Promise.resolve(new Function("app", "document", "activeDocument", `return (${expr});`)(app, doc, doc) as unknown);
			} catch {
				return Promise.resolve(undefined);
			}
		});
		let atShot: { ready: Set<string>; cli: Set<string>; node: boolean; path: Map<string, unknown>; clears: number } | undefined;
		(deps.cdp.screenshot as ReturnType<typeof vi.fn>).mockImplementation(async () => {
			atShot = {
				ready: await plugin.detectAgents(),
				cli: await plugin.probeCliOnly(),
				node: await plugin.probeNode(),
				path: await plugin.probePathMissing(),
				clears: plugin.clears,
			};
			throw new Error("boom");
		});
		await expect(
			captureEntry(makeEntry({ initialState: { forceGettingStarted: { defaultAgentId: "kiro-cli", detectedAgentIds: [] } } }), deps),
		).rejects.toThrow();
		expect(atShot?.ready.size).toBe(0);
		expect(atShot?.cli.size).toBe(0);
		expect(atShot?.node).toBe(true);
		expect(atShot?.path.size).toBe(0);
		expect(atShot?.clears).toBe(1);
		for (const m of ["probeInstalledAgents", "probeCliOnly", "probeNode", "probePathMissing"]) {
			expect(Object.prototype.hasOwnProperty.call(plugin, m)).toBe(false);
		}
		expect((await plugin.detectAgents()).has("claude-code-acp")).toBe(true);
		expect(plugin.clears).toBe(2);
		expect(plugin.settings.defaultAgentId).toBe("claude-code-acp");
	});
});

describe("captureEntry — a failing setup step still restores everything applied before it", () => {
	it("restores the version, lastSeen and plugin settings when the whatsNew step fails part-way", async () => {
		const plugin = {
			manifest: { version: "2.4.0" },
			settings: { lastSeenVersion: "2.4.0", tabDisplay: "vertical" } as Record<string, unknown>,
			settingsService: {
				calls: 0,
				updateSettings(p: Record<string, unknown>) {
					this.calls++;
					// Like settings-service: commit in memory, then flush. The whatsNew
					// step's lastSeen write is the second call; its flush fails.
					Object.assign(plugin.settings, p);
					if (this.calls === 2) return Promise.reject(new Error("disk full"));
					return Promise.resolve();
				},
			},
		};
		const app = { plugins: { plugins: { "agent-console": plugin } }, vault: { setConfig: () => {} }, workspace: { openLinkText: () => {}, detachLeavesOfType: () => {} } };
		const doc = { querySelectorAll: () => [], querySelector: () => null, body: { classList: { add() {}, remove() {} } } };
		const deps = makeDeps({ whatsNewHighlights: [{ version: "2.6.0" }] });
		(deps.cdp as unknown as { evaluate: unknown }).evaluate = vi.fn((expr: string) => {
			try {
				// eslint-disable-next-line @typescript-eslint/no-implied-eval
				return Promise.resolve(new Function("app", "document", "activeDocument", `return (${expr});`)(app, doc, doc) as unknown);
			} catch (e) {
				return Promise.reject(e instanceof Error ? e : new Error(String(e)));
			}
		});
		await expect(captureEntry(makeEntry({ initialState: { whatsNew: "latest" } }), deps)).rejects.toThrow();
		expect(plugin.manifest.version).toBe("2.4.0");
		expect(plugin.settings.lastSeenVersion).toBe("2.4.0");
		expect(plugin.settings.tabDisplay).toBe("vertical");
		expect(deps.cdp.screenshot).not.toHaveBeenCalled();
	});
});

describe("ensureMainWindowActive — animation path and non-English titles", () => {
	const CLOSE = (e: string) => e.includes("app.setting.close()") && e.includes("activeDocument");
	it("runs before an animation entry's first frame", async () => {
		const deps = makeDeps();
		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		evalMock.mockImplementation((e: string) => Promise.resolve(CLOSE(e) ? "main" : undefined));
		await captureEntry(
			makeEntry({ animation: { fps: 5, maxBytes: 3_000_000, frames: [{ actions: [], holdMs: 200 }] } } as Partial<ManifestEntry>),
			deps,
		).catch(() => {});
		const evals = evalMock.mock.calls.map((c: unknown[]) => c[0] as string);
		const idx = evals.findIndex(CLOSE);
		expect(idx).toBeGreaterThanOrEqual(0);
		const shot = (deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
		expect(shot).toBeDefined();
		expect(evalMock.mock.invocationCallOrder[idx]).toBeLessThan(shot);
	});

	it("closes the settings window by its document, whatever its title says", async () => {
		const main = { title: "Welcome - studio" };
		const settingsDoc = { title: "Einstellungen - studio - Obsidian 1.15.0" };
		let active: object = settingsDoc;
		const app = { setting: { activeTab: { containerEl: { ownerDocument: settingsDoc } }, close: () => { active = main; } } };
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((expr: string) => {
			if (!expr.includes("activeDocument")) return Promise.resolve(undefined);
			// eslint-disable-next-line @typescript-eslint/no-implied-eval
			return Promise.resolve(new Function("app", "document", "activeDocument", `return (${expr});`)(app, main, active) as unknown);
		});
		await captureEntry(makeEntry(), deps);
		expect(active).toBe(main);
		expect(deps.cdp.screenshot).toHaveBeenCalled();
	});
});

describe("captureEntry — a settings patch whose disk write fails is still restored", () => {
	it("restores the per-entry patch when updateSettings commits in memory and then rejects", async () => {
		const plugin = {
			manifest: { version: "2.4.0" },
			settings: { tabDisplay: "vertical", tabRailWidth: 150 } as Record<string, unknown>,
			settingsService: {
				calls: 0,
				updateSettings(p: Record<string, unknown>) {
					this.calls++;
					Object.assign(plugin.settings, p);
					// The entry's patch is the first call; its flush fails.
					return this.calls === 1 ? Promise.reject(new Error("disk full")) : Promise.resolve();
				},
			},
		};
		const app = { plugins: { plugins: { "agent-console": plugin } }, vault: { setConfig: () => {} }, workspace: { openLinkText: () => {}, detachLeavesOfType: () => {} } };
		const doc = { querySelectorAll: () => [], querySelector: () => null, body: { classList: { add() {}, remove() {} } } };
		const deps = makeDeps();
		(deps.cdp as unknown as { evaluate: unknown }).evaluate = vi.fn((expr: string) => {
			try {
				// eslint-disable-next-line @typescript-eslint/no-implied-eval
				return Promise.resolve(new Function("app", "document", "activeDocument", `return (${expr});`)(app, doc, doc) as unknown);
			} catch (e) {
				return Promise.reject(e instanceof Error ? e : new Error(String(e)));
			}
		});
		await captureEntry(makeEntry({ initialState: { pluginSettings: { tabRailWidth: 32 } } }), deps).catch(() => {});
		expect(plugin.settings.tabRailWidth).toBe(150);
		expect(plugin.settings.tabDisplay).toBe("vertical");
	});
});

describe("selectEntries", () => {
	it("returns every entry without a filter, and the listed ones in manifest order with one", () => {
		const es = [makeEntry({ name: "a" }), makeEntry({ name: "b" }), makeEntry({ name: "c" })];
		expect(selectEntries(es).map((e) => e.name)).toEqual(["a", "b", "c"]);
		expect(selectEntries(es, "c,a").map((e) => e.name)).toEqual(["a", "c"]);
		expect(() => selectEntries(es, "a,zz")).toThrow(/zz/);
	});
});

describe("captureEntry — hover tooltip settles before capture", () => {
	it("waits in the page for the tooltip's fade-in to finish, after it appears and before the screenshot", async () => {
		const deps = makeDeps();
		await captureEntry(makeEntry({ initialState: { hoverSelector: ".side-dock-ribbon-action" } }), deps);
		const evalMock = deps.cdp.evaluate as ReturnType<typeof vi.fn>;
		const calls = evalMock.mock.calls as [string, { awaitPromise?: boolean }?][];
		const idx = calls.findIndex(([e]) => e.includes(".tooltip") && e.includes("getAnimations"));
		expect(idx).toBeGreaterThanOrEqual(0);
		expect(calls[idx][1]?.awaitPromise).toBe(true);
		const waitOrder = (deps.cdp.waitForElement as ReturnType<typeof vi.fn>).mock.invocationCallOrder.at(-1) ?? 0;
		const shot = (deps.cdp.screenshot as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
		expect(evalMock.mock.invocationCallOrder[idx]).toBeGreaterThan(waitOrder);
		expect(evalMock.mock.invocationCallOrder[idx]).toBeLessThan(shot);
	});
});

// [[Agent Console Isolated Screenshot Capture]] PR 2b: settings shots on the
// isolated driver. DOM work runs on the settings page (evaluateInSettings),
// app.* on the main page; the seeded agent paths never reach the capture.
describe("captureEntry — settings path on the isolated driver (PR 2b)", () => {
	type Fn = ReturnType<typeof vi.fn>;
	const PROBE = "__cleanliness_probe__";

	function isolatedDeps(o: { dpr?: number; probe?: { selectors: string[]; text: string[] }; rects?: unknown[]; pane?: unknown; inner?: number[] } = {}) {
		const deps = makeDeps();
		const cdp = deps.cdp as unknown as Record<string, Fn> & { isolated: boolean };
		cdp.isolated = true;
		const asked = () => (cdp.openSettingsHidden.mock.calls.at(-1)?.[1] as { width: number; height: number } | undefined) ?? { width: 0, height: 0 };
		cdp.evaluateInSettings = vi.fn((e: string) => {
			if (e.includes(PROBE)) return Promise.resolve(o.probe ?? { selectors: [], text: [] });
			if (e.includes("getBoundingClientRect"))
				return Promise.resolve({ dpr: o.dpr ?? 2, rects: o.rects ?? [{ x: 20, y: 30, width: 600, height: 500 }], pane: o.pane ?? null, inner: o.inner ?? [asked().width, asked().height] });
			return Promise.resolve(true);
		});
		return { deps, cdp };
	}
	const settingsEntry = (overrides: Partial<ManifestEntry> = {}) =>
		makeEntry({ name: "opencode-builtin", cropSelector: ".vertical-tab-content", initialState: { openSettings: "agent-console" }, ...overrides });
	const exprs = (fn: Fn) => fn.mock.calls.map((c: unknown[]) => c[0] as string);

	it("routes an openSettings entry to the settings path on the isolated driver", async () => {
		const { deps, cdp } = isolatedDeps();
		await captureEntry(settingsEntry(), deps);
		expect(cdp.openSettingsHidden).toHaveBeenCalledWith("agent-console", { width: 1200, height: 900, dpr: 2 });
		expect(cdp.captureSettingsWindow).toHaveBeenCalledTimes(1);
		expect(cdp.screenshot).not.toHaveBeenCalled();
	});

	it("keeps an openSettings entry on today's main-page path with the legacy driver", async () => {
		const deps = makeDeps();
		await captureEntry(settingsEntry(), deps);
		expect(deps.cdp.openSettingsHidden).not.toHaveBeenCalled();
		expect(deps.cdp.screenshot).toHaveBeenCalledTimes(1);
	});

	it("passes the entry's settingsWindowSize to the open", async () => {
		const { deps, cdp } = isolatedDeps();
		await captureEntry(settingsEntry({ settingsWindowSize: { width: 1000, height: 820 } }), deps);
		expect(cdp.openSettingsHidden).toHaveBeenCalledWith("agent-console", { width: 1000, height: 820, dpr: 2 });
	});

	it("runs DOM work on the settings page and app.* calls on the main page", async () => {
		const { deps, cdp } = isolatedDeps();
		await captureEntry(
			settingsEntry({
				mustShow: ".setting-page-back-button",
				initialState: {
					openSettings: "agent-console",
					openSettingPage: "OpenCode",
					clickSequence: [{ selector: ".a", waitFor: ".b" }],
					scrollToSettingText: "Path",
					scrollIntoViewSelector: ".c",
				},
			}),
			deps,
		);
		const inSettings = exprs(cdp.evaluateInSettings);
		expect(inSettings.some((e) => e.includes('"OpenCode"'))).toBe(true);
		expect(inSettings.some((e) => e.includes('"Path"') && e.includes("scrollIntoView"))).toBe(true);
		expect(inSettings.some((e) => e.includes('".c"') && e.includes("scrollIntoView"))).toBe(true);
		expect(inSettings.some((e) => e.includes(PROBE))).toBe(true);
		expect(inSettings.filter((e) => /\bapp\./.test(e))).toEqual([]);
		expect(exprs(cdp.evaluate).some((e) => e.includes("app.setting.close"))).toBe(true);
	});

	it("opens the named settings row, waits for its page, then captures", async () => {
		const { deps, cdp } = isolatedDeps();
		await captureEntry(settingsEntry({ initialState: { openSettings: "agent-console", openSettingPage: "OpenCode" } }), deps);
		const inSettings = exprs(cdp.evaluateInSettings);
		const click = inSettings.findIndex((e) => e.includes('"OpenCode"') && e.includes(".click()"));
		const wait = inSettings.findIndex((e, i) => i > click && e.includes(".setting-page-back-button"));
		expect(click).toBeGreaterThanOrEqual(0);
		expect(wait).toBeGreaterThan(click);
		expect(cdp.evaluateInSettings.mock.invocationCallOrder[wait]).toBeLessThan(cdp.captureSettingsWindow.mock.invocationCallOrder[0]);
	});

	it("fails the entry, naming the row, when no settings row has that name", async () => {
		const { deps, cdp } = isolatedDeps();
		cdp.evaluateInSettings.mockImplementation((e: string) => Promise.resolve(e.includes('"OpenCode"') ? false : true));
		await expect(captureEntry(settingsEntry({ initialState: { openSettings: "agent-console", openSettingPage: "OpenCode" } }), deps)).rejects.toThrow(/no settings row named "OpenCode"/);
		expect(cdp.captureSettingsWindow).not.toHaveBeenCalled();
	});

	it("fails before capture when forbidden text shows in the settings page, checking input values too", async () => {
		const { deps, cdp } = isolatedDeps({ probe: { selectors: [], text: ["/Users/"] } });
		await expect(captureEntry(settingsEntry({ forbiddenText: ["/Users/", "AC_VIDEO_RUN"] }), deps)).rejects.toThrow(/forbidden text present: "\/Users\/"/);
		expect(cdp.captureSettingsWindow).not.toHaveBeenCalled();
		const probe = exprs(cdp.evaluateInSettings).find((e) => e.includes(PROBE)) ?? "";
		expect(probe).toContain('"/Users/"');
		expect(probe).toContain("input, textarea");
		expect(probe).toContain("activeDocument");
	});

	it("fails the entry when the settings page doesn't render at the run's DPR", async () => {
		const { deps, cdp } = isolatedDeps({ dpr: 1 });
		await expect(captureEntry(settingsEntry(), deps)).rejects.toThrow(/settings window devicePixelRatio is 1, expected 2/);
		expect(cdp.captureSettingsWindow).not.toHaveBeenCalled();
	});

	it("crops a cropSelectors union on the settings path", async () => {
		const { deps } = isolatedDeps({ rects: [{ x: 20, y: 30, width: 100, height: 50 }, { x: 200, y: 300, width: 50, height: 40 }] });
		await captureEntry(settingsEntry({ cropSelector: undefined, cropSelectors: [".a", ".b"], cropPadding: 10 }), deps);
		// union {20,30,230,310} + 10 padding at dpr 2 → {20,40,500,660}
		const sharpInstance = (deps.sharp as unknown as Fn).mock.results[0].value;
		expect(sharpInstance.extract).toHaveBeenCalledWith({ left: 20, top: 40, width: 500, height: 660 });
	});

	it("fails the entry, naming the selector, when a crop selector is missing in the settings page", async () => {
		const { deps } = isolatedDeps({ rects: [{ x: 1, y: 1, width: 1, height: 1 }, null] });
		await expect(captureEntry(settingsEntry({ cropSelector: undefined, cropSelectors: [".a", ".gone"] }), deps)).rejects.toThrow(/cropSelector "\.gone" not found in the settings window/);
	});

	it("runs the content guard on a settings capture and deletes a blank one", async () => {
		const { deps } = isolatedDeps();
		(deps.loadRaw as Fn).mockResolvedValue({ data: Buffer.from([9, 9, 9, 255]), channels: 4 });
		await expect(captureEntry(settingsEntry(), deps)).rejects.toThrow(/content guard/);
		expect(deps.unlink).toHaveBeenCalledTimes(1);
	});

	// The seeded run writes absolute agent paths and the run marker into
	// data.json, and the settings UI shows each agent's Path and Environment.
	function seededPage() {
		const settings: Record<string, unknown> = {
			defaultAgentId: "claude-code-acp",
			lastUsedModes: {},
			claude: { id: "claude-code-acp", command: "/Users/me/bin/claude-agent-acp", args: [], env: [{ key: "HOME", value: "/Users/me" }, { key: "AC_VIDEO_RUN", value: "r1" }] },
			kiro: { id: "kiro-cli", command: "/Users/me/bin/kiro-cli", args: ["acp"], env: [{ key: "AC_VIDEO_RUN", value: "r1" }] },
			customAgents: [{ id: "c1", command: "/Users/me/c", args: [], env: [] }],
		};
		const app = {
			plugins: { plugins: { "agent-console": { settings, settingsService: { updateSettings: (p: Record<string, unknown>) => { Object.assign(settings, p); return Promise.resolve(); } } } } },
			setting: { close: () => {} },
			vault: { setConfig: () => {} },
			workspace: { openLinkText: () => {}, detachLeavesOfType: () => {} },
		};
		const evaluate = vi.fn((expr: string) => {
			try {
				// eslint-disable-next-line @typescript-eslint/no-implied-eval
				const doc = { querySelectorAll: () => [], querySelector: () => null };
				return Promise.resolve(new Function("app", "document", "activeDocument", `return (${expr});`)(app, doc, doc) as unknown);
			} catch {
				return Promise.resolve(undefined);
			}
		});
		return { settings, evaluate };
	}
	const TEMPLATE = {
		claude: { command: "claude-agent-acp", env: [{ key: "AWS_REGION", value: "us-west-2" }] },
		kiro: { command: "kiro-cli", env: [] },
		customAgents: [],
	};

	it("shows the template's agent command and env while settings are open, then restores the seeded values", async () => {
		const page = seededPage();
		const { deps, cdp } = isolatedDeps();
		cdp.evaluate = page.evaluate;
		deps.agentTemplate = TEMPLATE;
		let during: unknown;
		cdp.captureSettingsWindow.mockImplementation(() => {
			during = JSON.parse(JSON.stringify({ claude: page.settings.claude, kiro: page.settings.kiro, customAgents: page.settings.customAgents }));
			return Promise.resolve();
		});
		await captureEntry(settingsEntry(), deps);
		expect(during).toEqual({
			claude: { id: "claude-code-acp", command: "claude-agent-acp", args: [], env: [{ key: "AWS_REGION", value: "us-west-2" }] },
			kiro: { id: "kiro-cli", command: "kiro-cli", args: ["acp"], env: [] },
			customAgents: [],
		});
		expect((page.settings.claude as { command: string }).command).toBe("/Users/me/bin/claude-agent-acp");
		expect((page.settings.kiro as { env: unknown[] }).env).toEqual([{ key: "AC_VIDEO_RUN", value: "r1" }]);
		expect(page.settings.customAgents).toEqual([{ id: "c1", command: "/Users/me/c", args: [], env: [] }]);
	});

	it("swaps the template in before settings open and restores the seeded values when the capture throws", async () => {
		const page = seededPage();
		const { deps, cdp } = isolatedDeps();
		cdp.evaluate = page.evaluate;
		deps.agentTemplate = TEMPLATE;
		let atOpen = "";
		cdp.openSettingsHidden.mockImplementation(() => {
			atOpen = (page.settings.claude as { command: string }).command;
			return Promise.resolve();
		});
		cdp.captureSettingsWindow.mockRejectedValue(new Error("boom"));
		await expect(captureEntry(settingsEntry(), deps)).rejects.toThrow(/boom/);
		expect(atOpen).toBe("claude-agent-acp");
		expect((page.settings.claude as { command: string }).command).toBe("/Users/me/bin/claude-agent-acp");
	});

	// D3: the user's ~/.claude defaultMode can be "auto", which applies edits
	// with no permission card. sessionMode sets the saved mode pick, so the
	// new session starts in that mode through the plugin's restore path.
	it("sets the saved mode pick for the default agent before the panel opens, and restores it", async () => {
		const page = seededPage();
		const deps = makeDeps();
		(deps.cdp as unknown as { evaluate: unknown }).evaluate = page.evaluate;
		let atOpen: unknown;
		(deps.cdp.executeCommand as Fn).mockImplementation((id: string) => {
			if (id === "agent-console:open-chat-view") atOpen = { ...(page.settings.lastUsedModes as object) };
			return Promise.resolve();
		});
		await captureEntry(makeEntry({ initialState: { clickRibbon: true, sessionMode: "default" } }), deps);
		expect(atOpen).toEqual({ "claude-code-acp": "default" });
		expect(page.settings.lastUsedModes).toEqual({});
	});

	it("uses the entry's agentId for the mode pick and restores it when the capture throws", async () => {
		const page = seededPage();
		page.settings.lastUsedModes = { "claude-code-acp": "plan" };
		const deps = makeDeps();
		(deps.cdp as unknown as { evaluate: unknown }).evaluate = page.evaluate;
		let atOpen: unknown;
		(deps.cdp.executeCommand as Fn).mockImplementation(() => {
			atOpen = { ...(page.settings.lastUsedModes as object) };
			return Promise.resolve();
		});
		(deps.cdp.screenshot as Fn).mockRejectedValue(new Error("boom"));
		await expect(captureEntry(makeEntry({ agentId: "kiro-cli", initialState: { clickRibbon: true, sessionMode: "default" } }), deps)).rejects.toThrow(/boom/);
		expect(atOpen).toEqual({ "claude-code-acp": "plan", "kiro-cli": "default" });
		expect(page.settings.lastUsedModes).toEqual({ "claude-code-acp": "plan" });
	});
});

// Review round 1 of PR 2b.
describe("captureEntry — settings path, review round 1 (PR 2b)", () => {
	type Fn = ReturnType<typeof vi.fn>;
	const PROBE = "__cleanliness_probe__";
	function isoDeps(geom: Record<string, unknown> = {}) {
		const deps = makeDeps();
		const cdp = deps.cdp as unknown as Record<string, Fn> & { isolated: boolean };
		cdp.isolated = true;
		const asked = () => (cdp.openSettingsHidden.mock.calls.at(-1)?.[1] as { width: number; height: number } | undefined) ?? { width: 0, height: 0 };
		cdp.evaluateInSettings = vi.fn((e: string) => {
			if (e.includes(PROBE)) return Promise.resolve({ selectors: [], text: [] });
			if (e.includes("getBoundingClientRect"))
				return Promise.resolve({ dpr: 2, rects: [{ x: 20, y: 30, width: 600, height: 500 }], pane: null, inner: [asked().width, asked().height], ...geom });
			return Promise.resolve(true);
		});
		return { deps, cdp };
	}
	const entry = (o: Partial<ManifestEntry> = {}) =>
		makeEntry({ name: "settings-agent-page", cropSelector: ".vertical-tab-content", initialState: { openSettings: "agent-console" }, ...o });

	it("never lets the crop padding reach past the settings pane (no titlebar or nav in the shot)", async () => {
		const pane = { x: 20, y: 30, width: 300, height: 200 };
		const { deps } = isoDeps({ pane, rects: [pane] });
		await captureEntry(entry({ cropPadding: 16 }), deps);
		const sharpInstance = (deps.sharp as unknown as Fn).mock.results[0].value;
		// rect = pane; padding 16 would give {4,14,332,232}; clamped to the pane → {20,30,300,200}, at dpr 2
		expect(sharpInstance.extract).toHaveBeenCalledWith({ left: 40, top: 60, width: 600, height: 400 });
	});

	it("gives settings shots the shared drop shadow, before the content guard reads the file", async () => {
		const { deps } = isoDeps();
		const post = vi.fn().mockResolvedValue(undefined);
		deps.postProcess = post;
		await captureEntry(entry(), deps);
		expect(post).toHaveBeenCalledTimes(1);
		expect(post.mock.invocationCallOrder[0]).toBeLessThan((deps.loadRaw as Fn).mock.invocationCallOrder[0]);
	});

	it("fails the entry when the settings page doesn't render at the requested size", async () => {
		const { deps, cdp } = isoDeps({ inner: [1000, 900] });
		await expect(captureEntry(entry(), deps)).rejects.toThrow(/settings window renders at 1000×900, expected 1200×900/);
		expect(cdp.captureSettingsWindow).not.toHaveBeenCalled();
	});

	it("checks the run's own seeded strings, inside the crop, after the geometry read", async () => {
		const { deps, cdp } = isoDeps({ pane: { x: 20, y: 30, width: 600, height: 500 } });
		deps.seededText = ["/opt/homebrew/bin/claude-agent-acp", "run-123"];
		await captureEntry(entry({ forbiddenText: ["/Users/"] }), deps);
		const calls = cdp.evaluateInSettings.mock.calls.map((c: unknown[]) => c[0] as string);
		const probeIdx = calls.findIndex((e) => e.includes(PROBE));
		const geomIdx = calls.findIndex((e) => e.includes("getBoundingClientRect"));
		expect(calls[probeIdx]).toContain('"/opt/homebrew/bin/claude-agent-acp"');
		expect(calls[probeIdx]).toContain('"run-123"');
		expect(calls[probeIdx]).toContain('"/Users/"');
		expect(calls[probeIdx]).toContain('{"x":20,"y":30,"width":600,"height":500}');
		expect(geomIdx).toBeLessThan(probeIdx);
	});

	function seeded(onRestore?: () => Promise<void>) {
		const settings: Record<string, unknown> = {
			defaultAgentId: "claude-code-acp",
			claude: { id: "claude-code-acp", command: "/opt/x/claude-agent-acp", env: [{ key: "AC_VIDEO_RUN", value: "r1" }] },
			newagent: { id: "new", command: "/opt/x/new", env: [{ key: "HOME", value: "/Users/me" }] },
			customAgents: [],
		};
		let calls = 0;
		const app = {
			plugins: { plugins: { "agent-console": { settings, settingsService: { updateSettings: (p: Record<string, unknown>) => {
				calls++;
				// Like the real settings writer: the change lands in memory
				// before the disk write, which is what can fail.
				Object.assign(settings, p);
				if (onRestore && "claude" in p) return onRestore();
				return Promise.resolve();
			} } } } },
			setting: { close: () => {} },
			workspace: { openLinkText: () => {} },
		};
		const evaluate = vi.fn((expr: string) => {
			try {
				// eslint-disable-next-line @typescript-eslint/no-implied-eval
				const doc = { querySelectorAll: () => [], querySelector: () => null };
				return Promise.resolve(new Function("app", "document", "activeDocument", `return (${expr});`)(app, doc, doc) as unknown);
			} catch (e) {
				return Promise.reject(e instanceof Error ? e : new Error(String(e)));
			}
		});
		return { settings, evaluate, calls: () => calls };
	}

	it("swaps every agent the template names, not a hand-kept list", async () => {
		const page = seeded();
		const { deps, cdp } = isoDeps();
		cdp.evaluate = page.evaluate;
		deps.agentTemplate = { claude: { command: "claude-agent-acp", env: [] }, newagent: { command: "new", env: [] }, customAgents: [] };
		let during = "";
		cdp.captureSettingsWindow.mockImplementation(() => {
			during = (page.settings.newagent as { command: string }).command;
			return Promise.resolve();
		});
		await captureEntry(entry(), deps);
		expect(during).toBe("new");
		expect((page.settings.newagent as { command: string }).command).toBe("/opt/x/new");
	});

	it("warns, and keeps the capture's own result, when only the restore's disk write fails (N1)", async () => {
		const page = seeded(() => Promise.reject(new Error("disk full")));
		const { deps, cdp } = isoDeps();
		const warn = vi.fn();
		deps.warn = warn;
		cdp.evaluate = page.evaluate;
		deps.agentTemplate = { claude: { command: "claude-agent-acp", env: [] }, customAgents: [] };
		await expect(captureEntry(entry(), deps)).resolves.toBeUndefined();
		expect((page.settings.claude as { command: string }).command).toBe("/opt/x/claude-agent-acp");
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(/"settings-agent-page".*disk full.*read back as restored/));
		const page2 = seeded(() => Promise.reject(new Error("disk full")));
		cdp.evaluate = page2.evaluate;
		cdp.captureSettingsWindow.mockRejectedValue(new Error("boom"));
		await expect(captureEntry(entry(), deps)).rejects.toThrow(/^boom$/);
		expect(warn).toHaveBeenCalledTimes(2);
	});
});

describe("captureAll — a failed agent-settings restore stops the run", () => {
	it("skips every later entry with the reason, instead of shooting them with another entry's agent config", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((e: string) => {
			if (e.includes("JSON.parse(") && e.includes("updateSettings")) return Promise.reject(new Error("disk full"));
			if (e.includes("JSON.stringify(") && e.includes(".reduce(")) return Promise.resolve(e.includes("__acReadBack") ? '{"x":2}' : '{"x":1}');
			return Promise.resolve(undefined);
		});
		const results = await captureAll([makeEntry({ name: "a" }), makeEntry({ name: "b" }), makeEntry({ name: "c" })], deps);
		expect(results.map((r) => [r.name, r.success])).toEqual([["a", false], ["b", false], ["c", false]]);
		expect(results[0].error).toMatch(/couldn't restore the agent settings after "a": disk full/);
		expect(results[1].error).toMatch(/not captured: "a" couldn't restore the agent settings/);
		expect(deps.cdp.screenshot).toHaveBeenCalledTimes(1);
	});
});

describe("captureAll — restore failure, review round 3", () => {
	it("still reports skipped entries as skipped after the run stops", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((e: string) => {
			if (e.includes("JSON.parse(") && e.includes("updateSettings")) return Promise.reject(new Error("disk full"));
			if (e.includes("JSON.stringify(") && e.includes(".reduce(")) return Promise.resolve(e.includes("__acReadBack") ? '{"x":2}' : '{"x":1}');
			return Promise.resolve(undefined);
		});
		const results = await captureAll([makeEntry({ name: "a" }), makeEntry({ name: "menu", captureMode: "screen" }), makeEntry({ name: "c" })], deps, { skip: legacySkipReason });
		expect(results.map((r) => [r.name, r.success, Boolean(r.skipped)])).toEqual([["a", false, false], ["menu", true, true], ["c", false, false]]);
	});

	it("doesn't stop the run when the restore's response is lost but the settings are back", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((e: string) => {
			// The legacy CLI drops a response when window focus shifts.
			if (e.includes("JSON.parse(") && e.includes("updateSettings")) return Promise.reject(new Error("CDP evaluate: empty output from obsidian"));
			if (e.includes("JSON.stringify(") && e.includes(".reduce(")) return Promise.resolve('{"x":1}');
			return Promise.resolve(undefined);
		});
		const results = await captureAll([makeEntry({ name: "a" }), makeEntry({ name: "b" })], deps);
		expect(results.map((r) => [r.name, r.success])).toEqual([["a", true], ["b", true]]);
	});
});

// The settings window sits under the user's pointer while invisible, so a
// row could be captured in its hover state.
describe("captureEntry — settings shots never show a hover state", () => {
	type Fn = ReturnType<typeof vi.fn>;
	it("turns pointer hover off in the settings page before the cleanliness check and the capture", async () => {
		const deps = makeDeps();
		const cdp = deps.cdp as unknown as Record<string, Fn> & { isolated: boolean };
		cdp.isolated = true;
		cdp.evaluateInSettings = vi.fn((e: string) => {
			if (e.includes("__cleanliness_probe__")) return Promise.resolve({ selectors: [], text: [] });
			if (e.includes("getBoundingClientRect"))
				return Promise.resolve({ dpr: 2, rects: [{ x: 20, y: 30, width: 600, height: 500 }], pane: null, inner: [1200, 900] });
			return Promise.resolve(true);
		});
		await captureEntry(makeEntry({ name: "s", cropSelector: ".vertical-tab-content", initialState: { openSettings: "agent-console" } }), deps);
		const calls = cdp.evaluateInSettings.mock.calls.map((c: unknown[]) => c[0] as string);
		const noHover = calls.findIndex((e) => e.includes("pointer-events: none"));
		const probe = calls.findIndex((e) => e.includes("__cleanliness_probe__"));
		expect(noHover).toBeGreaterThanOrEqual(0);
		expect(noHover).toBeLessThan(probe);
		expect(calls[probe]).toContain('".setting-item:hover"');
		expect(cdp.evaluateInSettings.mock.invocationCallOrder[noHover]).toBeLessThan(cdp.captureSettingsWindow.mock.invocationCallOrder[0]);
	});
});

describe("captureEntry — settings crop padding and pointer, review round 5", () => {
	type Fn = ReturnType<typeof vi.fn>;
	function deps2(rect: Record<string, number>) {
		const deps = makeDeps();
		const cdp = deps.cdp as unknown as Record<string, Fn> & { isolated: boolean };
		cdp.isolated = true;
		cdp.settingsPointerAway = vi.fn().mockResolvedValue(undefined);
		cdp.evaluateInSettings = vi.fn((e: string) => {
			if (e.includes("__cleanliness_probe__")) return Promise.resolve({ selectors: [], text: [] });
			if (e.includes("getBoundingClientRect"))
				return Promise.resolve({ dpr: 2, rects: [rect], pane: { x: 250, y: 30, width: 950, height: 570 }, inner: [1200, 900] });
			return Promise.resolve(true);
		});
		return { deps, cdp };
	}
	const entry = () => makeEntry({ name: "s", cropSelector: ".vertical-tab-content", cropPadding: 16, initialState: { openSettings: "agent-console" } });

	it("stops the padding at the nearest dropped unit", async () => {
		const { deps } = deps2({ x: 375, y: 50, width: 300, height: 200, limitBottom: 258 });
		await captureEntry(entry(), deps);
		const sharpInstance = (deps.sharp as unknown as Fn).mock.results[0].value;
		// box 50..250 + 16 would end at 266; the next card starts at 258 → bottom 257, at dpr 2
		expect(sharpInstance.extract).toHaveBeenCalledWith({ left: 718, top: 68, width: 664, height: 446 });
	});

	it("moves the settings page's pointer away after hover is turned off and before the capture", async () => {
		const { deps, cdp } = deps2({ x: 375, y: 50, width: 300, height: 200 });
		await captureEntry(entry(), deps);
		const calls = cdp.evaluateInSettings.mock.calls.map((c: unknown[]) => c[0] as string);
		const style = cdp.evaluateInSettings.mock.invocationCallOrder[calls.findIndex((e) => e.includes("pointer-events: none"))];
		const away = cdp.settingsPointerAway.mock.invocationCallOrder[0];
		expect(away).toBeGreaterThan(style);
		expect(away).toBeLessThan(cdp.captureSettingsWindow.mock.invocationCallOrder[0]);
	});
});

describe("captureEntry — the no-hover style doesn't outlive the entry", () => {
	it("removes the style from the workspace page after the settings window closes, even when the capture fails", async () => {
		const deps = makeDeps();
		(deps.cdp.captureSettingsWindow as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("boom"));
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((e: string) =>
			Promise.resolve(e.includes("getBoundingClientRect") ? { dpr: 2, rects: [{ x: 0, y: 0, width: 10, height: 10 }], pane: null, inner: [1200, 900] } : e.includes("__cleanliness_probe__") ? { selectors: [], text: [] } : true),
		);
		await expect(captureEntry(makeEntry({ captureMode: "settings-window", cropSelector: ".x", initialState: { openSettings: "agent-console" } }), deps)).rejects.toThrow(/boom/);
		const calls = (deps.cdp.evaluate as ReturnType<typeof vi.fn>).mock.calls.map((c: unknown[]) => c[0] as string);
		const close = calls.findIndex((e) => e.includes("app.setting.close()") && e.includes('"closed"'));
		const remove = calls.findIndex((e) => e.includes('document.getElementById("ac-capture-no-hover")') && e.includes(".remove()"));
		expect(close).toBeGreaterThanOrEqual(0);
		expect(remove).toBeGreaterThan(close);
	});
});

describe("clampPadding, review round 6", () => {
	it("ignores a limit that lies inside the content itself (several crop selectors)", () => {
		const content = { x: 375, y: 46, width: 700, height: 554 };
		const padded = { x: 359, y: 30, width: 732, height: 586 };
		// One box's dropped group (limitBottom 288) sits inside another box.
		expect(clampPadding(padded, [{ limitBottom: 288 }, {}], content)).toEqual(padded);
	});

	it("honours a limit within the content-box rounding slack (0.5 px)", () => {
		const content = { x: 375, y: 50, width: 700, height: 200 };
		const padded = { x: 359, y: 34, width: 732, height: 232 };
		// The crop expression reports a dropped unit up to 0.5 px inside the content edge.
		expect(clampPadding(padded, [{ limitBottom: 249.6 }], content)).toEqual({ x: 359, y: 34, width: 732, height: 216 });
	});

	it("doesn't shave a kept row that a dropped row touches", () => {
		const content = { x: 375, y: 50, width: 700, height: 200 };
		const padded = { x: 359, y: 34, width: 732, height: 232 };
		expect(clampPadding(padded, [{ limitBottom: 250 }], content)).toEqual({ x: 359, y: 34, width: 732, height: 216 });
	});
});

describe("captureEntry — the no-hover style is removed even when closing settings fails", () => {
	it("still removes the style from the workspace page", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((e: string) => {
			if (e.includes("app.setting.close()") && e.includes('"closed"')) return Promise.reject(new Error("close failed"));
			return Promise.resolve(e.includes("getBoundingClientRect") ? { dpr: 2, rects: [{ x: 0, y: 0, width: 10, height: 10 }], pane: null, inner: [1200, 900] } : e.includes("__cleanliness_probe__") ? { selectors: [], text: [] } : true);
		});
		await expect(captureEntry(makeEntry({ captureMode: "settings-window", cropSelector: ".x", initialState: { openSettings: "agent-console" } }), deps)).rejects.toThrow(/close failed/);
		const calls = (deps.cdp.evaluate as ReturnType<typeof vi.fn>).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(calls.some((e) => e.includes('document.getElementById("ac-capture-no-hover")') && e.includes(".remove()"))).toBe(true);
	});
});

// header-session-title: a header shot fixes the chat's title.
describe("captureEntry — initialState.tabLabel", () => {
	type Fn = ReturnType<typeof vi.fn>;
	const LABEL = (e: string) => e.includes("setTabLabel") && e.includes("Release prep");
	it("renames the active tab with a custom label once the entry's tabs are set up, before the capture", async () => {
		const deps = makeDeps();
		const cdp = deps.cdp as unknown as Record<string, Fn>;
		cdp.evaluate.mockImplementation((e: string) => Promise.resolve(LABEL(e) ? true : e.includes("__acTabLabel") ? "Release prep" : undefined));
		await captureEntry(makeEntry({ promptFile: "connect.txt", initialState: { clickRibbon: true, tabLabel: "Release prep" } }), deps);
		const evals = cdp.evaluate.mock.calls.map((c: unknown[]) => c[0] as string);
		const i = evals.findIndex(LABEL);
		expect(i).toBeGreaterThanOrEqual(0);
		expect(evals[i]).toContain("activeTabId");
		expect(evals[i]).toMatch(/"Release prep", true\)/);
		const order = cdp.evaluate.mock.invocationCallOrder[i];
		const open = cdp.executeCommand.mock.calls.findIndex((c: unknown[]) => c[0] === "agent-console:open-chat-view");
		expect(cdp.executeCommand.mock.invocationCallOrder[open]).toBeLessThan(order);
		// After the prompt, so it overrides the prompt's automatic label, and before the capture.
		expect(cdp.clickElement.mock.invocationCallOrder[0]).toBeLessThan(order);
		expect(order).toBeLessThan(cdp.screenshot.mock.invocationCallOrder[0]);
	});

	it("fails the entry when there is no active tab to label, instead of shooting the clock title", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as Fn).mockImplementation((e: string) => Promise.resolve(LABEL(e) ? false : undefined));
		await expect(captureEntry(makeEntry({ name: "pill", initialState: { clickRibbon: true, tabLabel: "Release prep" } }), deps)).rejects.toThrow(
			/tabLabel: "pill" — no active chat tab to label/,
		);
		expect(deps.cdp.screenshot).not.toHaveBeenCalled();
	});

	it("labels the tab a quick-prompt link opens, not the one it leaves behind (review rounds 2–3)", async () => {
		const deps = makeDeps();
		const cdp = deps.cdp as unknown as Record<string, Fn>;
		cdp.evaluate.mockImplementation((e: string) => Promise.resolve(LABEL(e) ? true : e.includes("__acTabLabel") ? "Release prep" : undefined));
		await captureEntry(makeEntry({ initialState: { clickRibbon: true, tabLabel: "Release prep", fireQuickPromptUri: { prompt: "draft-a-reply" } } }), deps);
		const evals = cdp.evaluate.mock.calls.map((c: unknown[]) => c[0] as string);
		const labels = evals.map((e, i) => (LABEL(e) ? cdp.evaluate.mock.invocationCallOrder[i] : -1)).filter((o) => o > 0);
		const uri = evals.findIndex((e) => e.includes("handleQuickPromptUri"));
		// Once, after the link opened its tab, so no background tab carries it.
		expect(labels).toHaveLength(1);
		expect(labels[0]).toBeGreaterThan(cdp.evaluate.mock.invocationCallOrder[uri]);
	});

	it("fails the entry when the shot's tab doesn't carry the label at capture time (review round 2)", async () => {
		const deps = makeDeps();
		(deps.cdp.evaluate as Fn).mockImplementation((e: string) => Promise.resolve(LABEL(e) ? true : e.includes("__acTabLabel") ? "Claude Code 08:14 AM" : undefined));
		await expect(captureEntry(makeEntry({ name: "pill", initialState: { clickRibbon: true, tabLabel: "Release prep" } }), deps)).rejects.toThrow(
			/tabLabel: "pill" — the shot's tab is labeled "Claude Code 08:14 AM", not "Release prep"/,
		);
		expect(deps.cdp.screenshot).not.toHaveBeenCalled();
	});

	it("labels the tab before a hover, so a tooltip built from the title shows it (review round 4)", async () => {
		const deps = makeDeps();
		const cdp = deps.cdp as unknown as Record<string, Fn>;
		cdp.evaluate.mockImplementation((e: string) => Promise.resolve(LABEL(e) ? true : e.includes("__acTabLabel") ? "Release prep" : undefined));
		await captureEntry(makeEntry({ initialState: { clickRibbon: true, tabLabel: "Release prep", hoverSelector: ".acp-header-branded" } }), deps);
		const evals = cdp.evaluate.mock.calls.map((c: unknown[]) => c[0] as string);
		const first = cdp.evaluate.mock.invocationCallOrder[evals.findIndex(LABEL)];
		expect(first).toBeLessThan(cdp.hoverElement.mock.invocationCallOrder[0]);
	});

	it("does nothing without tabLabel", async () => {
		const deps = makeDeps();
		await captureEntry(makeEntry({ initialState: { clickRibbon: true } }), deps);
		const evals = (deps.cdp.evaluate as Fn).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(evals.some((e) => e.includes("setTabLabel"))).toBe(false);
	});
});

// PR 2c: the isolated driver captures the popover menus and the framed
// heroes from the page, never from the screen.
// [[Agent Console Isolated Screenshot Capture]] § Capture modes.
describe("captureEntry — isolated menus (captureMode screen, PR 2c)", () => {
	type Fn = ReturnType<typeof vi.fn>;
	const VIEWPORT = "__acViewport";
	function isoDeps(inner: [number, number] = [1400, 760]) {
		// The page capture at DPR 2.
		const sharp = makeMockSharp();
		(sharp() as unknown as Record<string, Fn>).metadata.mockResolvedValue({ width: 2800, height: 1520 });
		sharp.mockClear();
		const deps = makeDeps({ sharp: sharp as unknown as OrchestratorDeps["sharp"] });
		const cdp = deps.cdp as unknown as Record<string, Fn> & { isolated: boolean };
		cdp.isolated = true;
		cdp.evaluate.mockImplementation((e: string) => Promise.resolve(e.includes(VIEWPORT) ? inner : undefined));
		return { deps, cdp };
	}
	const menu = (o: Partial<ManifestEntry> = {}) =>
		makeEntry({
			name: "mode-selection",
			width: 1400,
			height: 600,
			captureMode: "screen",
			promptFile: "connect.txt",
			initialState: { openNote: "Welcome.md", clickRibbon: true, clickSelector: ".mode" },
			cropSelectors: [".menu", ".actions"],
			mustShow: ".menu .menu-item",
			...o,
		});

	it("captures the page, not the screen, and never pins or floats the window", async () => {
		const { deps, cdp } = isoDeps();
		await captureEntry(menu(), deps);
		expect(cdp.screenshot).toHaveBeenCalledTimes(1);
		expect(cdp.screenCaptureRegion).not.toHaveBeenCalled();
		expect(cdp.setWindowBounds).not.toHaveBeenCalled();
		expect(cdp.getWorkArea).not.toHaveBeenCalled();
		expect(cdp.getWindowBounds).not.toHaveBeenCalled();
		expect(cdp.setWindowAlwaysOnTop).not.toHaveBeenCalled();
	});

	it("waits for the DOM .menu after the click, and only for the turn to go idle before the capture (I09)", async () => {
		const { deps, cdp } = isoDeps();
		await captureEntry(menu(), deps);
		const waits = cdp.waitForElement.mock.calls.map((c: unknown[]) => c[0] as string);
		const menuWait = waits.indexOf(".menu");
		expect(menuWait).toBeGreaterThanOrEqual(0);
		expect(cdp.clickWithCoords.mock.invocationCallOrder[0]).toBeLessThan(cdp.waitForElement.mock.invocationCallOrder[menuWait]);
		const idle = waits.findIndex((s) => s.includes("agent-client-loading-indicator.agent-client-hidden"));
		expect(idle).toBeGreaterThanOrEqual(0);
		expect(cdp.waitForElement.mock.invocationCallOrder[idle]).toBeLessThan(cdp.screenshot.mock.invocationCallOrder[0]);
		expect(waits.some((s) => s.includes("agent-client-message-assistant"))).toBe(false);
	});

	it("asserts mustShow against the group crop", async () => {
		const { deps, cdp } = isoDeps();
		cdp.getElementBounds.mockImplementation((s: string) =>
			Promise.resolve(s === ".menu .menu-item" ? { x: 2000, y: 2000, width: 10, height: 10 } : { x: 0, y: 0, width: 100, height: 100 }),
		);
		await expect(captureEntry(menu(), deps)).rejects.toThrow(/mustShow assert: "mode-selection" — element \.menu \.menu-item .* outside the crop/);
		expect(cdp.screenshot).not.toHaveBeenCalled();
	});

	it("crops the menu and the toolbar at the capture DPR onto the entry's canvas", async () => {
		const { deps, cdp } = isoDeps();
		cdp.getElementBounds.mockImplementation((s: string) =>
			Promise.resolve(s === ".menu" ? { x: 300, y: 200, width: 200, height: 150 } : { x: 100, y: 380, width: 600, height: 30 }),
		);
		await captureEntry(menu(), deps);
		const sharpInstance = (deps.sharp as unknown as Fn).mock.results[0].value as Record<string, Fn>;
		// Union (100,200)–(700,410) plus 16 px padding, times DPR 2.
		expect(sharpInstance.extract).toHaveBeenCalledWith({ left: 168, top: 368, width: 1264, height: 484 });
		expect(sharpInstance.extend).toHaveBeenCalled();
	});

	it("checks cleanliness again after the turn goes idle, right before the capture (review round 1)", async () => {
		const { deps, cdp } = isoDeps();
		await captureEntry(menu(), deps);
		const waits = cdp.waitForElement.mock.calls.map((c: unknown[]) => c[0] as string);
		const idle = waits.findIndex((s) => s.includes("agent-client-loading-indicator.agent-client-hidden"));
		const evals = cdp.evaluate.mock.calls.map((c: unknown[]) => c[0] as string);
		const probes = evals.map((e, i) => (e.includes("__cleanliness_probe__") ? cdp.evaluate.mock.invocationCallOrder[i] : -1)).filter((o) => o > 0);
		expect(Math.max(...probes)).toBeGreaterThan(cdp.waitForElement.mock.invocationCallOrder[idle]);
		expect(Math.max(...probes)).toBeLessThan(cdp.screenshot.mock.invocationCallOrder[0]);
	});

	it("captures a menu with no prompt without waiting for a turn", async () => {
		const { deps, cdp } = isoDeps();
		await captureEntry(menu({ promptFile: undefined }), deps);
		const waits = cdp.waitForElement.mock.calls.map((c: unknown[]) => c[0] as string);
		expect(waits.some((s) => s.includes("agent-client-loading-indicator"))).toBe(false);
		expect(cdp.screenshot).toHaveBeenCalledTimes(1);
	});

	it("fails the entry when the page doesn't render at the capture viewport", async () => {
		const { deps, cdp } = isoDeps([1400, 949]);
		await expect(captureEntry(menu(), deps)).rejects.toThrow(/renders at 1400×949, expected 1400×760/);
		expect(cdp.screenshot).not.toHaveBeenCalled();
	});

	it("keeps the legacy screen path on the legacy driver", async () => {
		const deps = makeDeps();
		await captureEntry(menu({ cropSelectors: undefined, width: 100, height: 50, crop: { x: 0, y: 0, width: 100, height: 50 } }), deps);
		expect(deps.cdp.screenCaptureRegion).toHaveBeenCalled();
		expect(deps.cdp.screenshot).not.toHaveBeenCalled();
	});
});

// Review round 1: a failed hero viewport restore must not let later window
// shots capture at the hero size, so every isolated page capture checks.
describe("captureEntry — every isolated page capture checks the viewport", () => {
	type Fn = ReturnType<typeof vi.fn>;
	function isoDeps(inner: [number, number]) {
		const deps = makeDeps();
		const cdp = deps.cdp as unknown as Record<string, Fn> & { isolated: boolean };
		cdp.isolated = true;
		cdp.evaluate.mockImplementation((e: string) => Promise.resolve(e.includes("__acViewport") ? inner : undefined));
		return { deps, cdp };
	}
	it("fails a plain window entry left at the hero size", async () => {
		const { deps, cdp } = isoDeps([1600, 1000]);
		await expect(captureEntry(makeEntry({ name: "plain" }), deps)).rejects.toThrow(/"plain": the page renders at 1600×1000, expected 1400×760/);
		expect(cdp.screenshot).not.toHaveBeenCalled();
	});
	it("fails an animation entry left at the hero size, before its first frame", async () => {
		const { deps, cdp } = isoDeps([1600, 1000]);
		const gif = makeEntry({ name: "gif", animation: { fps: 1, maxBytes: 1000, frames: [{ holdMs: 100 }] } });
		await expect(captureEntry(gif, deps)).rejects.toThrow(/"gif": the page renders at 1600×1000, expected 1400×760/);
		expect(cdp.screenshot).not.toHaveBeenCalled();
	});
	it("passes at the capture viewport, and the legacy driver doesn't check", async () => {
		const { deps } = isoDeps([1400, 760]);
		await captureEntry(makeEntry({ name: "plain" }), deps);
		expect(deps.cdp.screenshot).toHaveBeenCalledTimes(1);
		const legacy = makeDeps();
		await captureEntry(makeEntry({ name: "plain" }), legacy);
		const evals = (legacy.cdp.evaluate as Fn).mock.calls.map((c: unknown[]) => c[0] as string);
		expect(evals.some((e) => e.includes("__acViewport"))).toBe(false);
	});
});

describe("captureEntry — isolated heroes (captureMode screen-window, PR 2c)", () => {
	type Fn = ReturnType<typeof vi.fn>;
	function isoDeps(o: { inner?: [number, number]; shot?: () => Promise<void> } = {}) {
		const sharpInstance = {
			extract: vi.fn().mockReturnThis(),
			resize: vi.fn().mockReturnThis(),
			extend: vi.fn().mockReturnThis(),
			raw: vi.fn().mockReturnThis(),
			png: vi.fn().mockReturnThis(),
			webp: vi.fn().mockReturnThis(),
			toFile: vi.fn().mockResolvedValue(undefined),
			metadata: vi.fn().mockResolvedValue({ width: 3200, height: 2000 }),
			toBuffer: vi.fn().mockResolvedValue(Buffer.from("rawpng")),
		};
		const frameImage = vi.fn().mockResolvedValue(undefined);
		const deps = makeDeps({ sharp: vi.fn().mockReturnValue(sharpInstance) as unknown as OrchestratorDeps["sharp"], frameImage });
		const cdp = deps.cdp as unknown as Record<string, Fn> & { isolated: boolean };
		cdp.isolated = true;
		cdp.evaluate.mockImplementation((e: string) => {
			if (e.includes("__acViewport")) return Promise.resolve(o.inner ?? [1600, 1000]);
			if (e.includes("chat-view-header")) return Promise.resolve(JSON.stringify({ header: "Claude Code", sel: 1 }));
			if (e.includes("tabs[0]?.tabId")) return Promise.resolve("tab-initial");
			if (e.includes("tabs.map")) return Promise.resolve(JSON.stringify(["t1", "t2"]));
			if (e.includes("session-history-item")) return Promise.resolve(true);
			return Promise.resolve(undefined);
		});
		if (o.shot) cdp.screenshot.mockImplementation(o.shot);
		return { deps, cdp, sharpInstance, frameImage };
	}
	const hero = () =>
		makeEntry({
			name: "multi-session",
			width: 1400,
			height: 900,
			captureMode: "screen-window",
			frame: { chrome: "none" },
			placement: "hero",
			crop: { x: 0, y: 0, width: 1600, height: 1000 },
			initialState: {
				openNotes: ["Weekly review.md"],
				clickRibbon: true,
				restoreSessions: { titles: ["Japan trip", "Launch check"], activeIndex: 1, requireActiveHeaderIncludes: "Claude Code", requireActiveSelector: ".callout" },
			},
		});

	it("renders at 1600×1000 from before the first drive until after the capture, then puts the capture viewport back", async () => {
		const { deps, cdp } = isoDeps();
		await captureEntry(hero(), deps);
		const vp = cdp.setViewport.mock;
		expect(vp.calls[0]).toEqual([1600, 1000, 2]);
		expect(vp.calls[vp.calls.length - 1]).toEqual([CAPTURE_VIEWPORT.width, CAPTURE_VIEWPORT.height, 2]);
		const evals = cdp.evaluate.mock.calls.map((c: unknown[]) => c[0] as string);
		const firstOpen = evals.findIndex((e) => e.includes("openLinkText"));
		expect(vp.invocationCallOrder[0]).toBeLessThan(cdp.evaluate.mock.invocationCallOrder[firstOpen]);
		expect(vp.invocationCallOrder[vp.calls.length - 1]).toBeGreaterThan(cdp.screenshot.mock.invocationCallOrder[0]);
	});

	it("captures the full page, not the screen, with no crop", async () => {
		const { deps, cdp, sharpInstance } = isoDeps();
		await captureEntry(hero(), deps);
		expect(cdp.screenshot).toHaveBeenCalledTimes(1);
		expect(cdp.screenCaptureRegion).not.toHaveBeenCalled();
		expect(cdp.setWindowBounds).not.toHaveBeenCalled();
		expect(cdp.clearViewport).not.toHaveBeenCalled();
		expect(sharpInstance.extract).not.toHaveBeenCalled();
		expect(sharpInstance.resize).toHaveBeenCalledWith(1400);
	});

	it("frames the shot with colored traffic lights at the downscaled size", async () => {
		const { deps, frameImage } = isoDeps();
		await captureEntry(hero(), deps);
		expect(frameImage).toHaveBeenCalledWith(
			path.join("/fake/repo", "docs", "public", "images", "multi-session.webp"),
			expect.objectContaining({ chrome: "none", trafficLights: { scale: 1400 / 1600 } }),
		);
	});

	it("puts the capture viewport back when the capture throws", async () => {
		const { deps, cdp } = isoDeps({ shot: () => Promise.reject(new Error("capture boom")) });
		await expect(captureEntry(hero(), deps)).rejects.toThrow(/capture boom/);
		const vp = cdp.setViewport.mock.calls;
		expect(vp[vp.length - 1]).toEqual([CAPTURE_VIEWPORT.width, CAPTURE_VIEWPORT.height, 2]);
	});

	it("fails the entry when the page doesn't render at the hero viewport", async () => {
		const { deps, cdp } = isoDeps({ inner: [1600, 949] });
		await expect(captureEntry(hero(), deps)).rejects.toThrow(/renders at 1600×949, expected 1600×1000/);
		expect(cdp.screenshot).not.toHaveBeenCalled();
	});

	it("names both failures when putting the viewport back fails too", async () => {
		const { deps, cdp } = isoDeps({ shot: () => Promise.reject(new Error("capture boom")) });
		cdp.setViewport.mockImplementation((w: number) => (w === CAPTURE_VIEWPORT.width ? Promise.reject(new Error("cdp gone")) : Promise.resolve()));
		await expect(captureEntry(hero(), deps)).rejects.toThrow(/capture boom.*couldn't put the 1400×760 viewport back.*cdp gone/);
	});
});

describe("captureEntry — isolated native <select> shot (PR 2c)", () => {
	type Fn = ReturnType<typeof vi.fn>;
	const REPLICA = "__acNativeSelectReplica";
	function isoDeps(replica: unknown = "ok") {
		const deps = makeDeps();
		const cdp = deps.cdp as unknown as Record<string, Fn> & { isolated: boolean };
		cdp.isolated = true;
		cdp.evaluateInSettings = vi.fn((e: string) => {
			if (e.includes(REPLICA)) return Promise.resolve(replica);
			if (e.includes("__cleanliness_probe__")) return Promise.resolve({ selectors: [], text: [] });
			if (e.includes("getBoundingClientRect"))
				return Promise.resolve({ dpr: 2, rects: [{ x: 20, y: 30, width: 600, height: 200 }, { x: 400, y: 60, width: 200, height: 150 }], pane: null, inner: [1200, 900] });
			return Promise.resolve(true);
		});
		return { deps, cdp };
	}
	const native = () =>
		makeEntry({
			name: "language-setting",
			captureMode: "screen",
			cropSelectors: [".setting-group:has(.lang)", "#ac-native-select-replica"],
			forbiddenText: ["/Users/"],
			mustShow: ".lang",
			initialState: { openSettings: "agent-console", openNativeSelect: ".lang select", scrollToSettingText: "Language" },
		});

	it("captures from the settings window with a DOM replica of the open list, never the OS popup", async () => {
		const { deps, cdp } = isoDeps();
		await captureEntry(native(), deps);
		expect(cdp.openSettingsHidden).toHaveBeenCalled();
		expect(cdp.openNativeSelect).not.toHaveBeenCalled();
		expect(cdp.screenCaptureRegion).not.toHaveBeenCalled();
		expect(cdp.focusWindow).not.toHaveBeenCalled();
		expect(cdp.captureSettingsWindow).toHaveBeenCalledTimes(1);
		const calls = cdp.evaluateInSettings.mock.calls.map((c: unknown[]) => c[0] as string);
		const replica = calls.findIndex((e) => e.includes(REPLICA));
		const geom = calls.findIndex((e) => e.includes("getBoundingClientRect") && !e.includes(REPLICA));
		expect(calls[replica]).toContain('".lang select"');
		expect(replica).toBeLessThan(geom);
		// Built last, after the scrolls, just before hover is turned off, so
		// nothing moves the select between the replica and the capture.
		const scroll = calls.findIndex((e) => e.includes("scrollIntoView"));
		const noHover = calls.findIndex((e) => e.includes("pointer-events: none"));
		const mustShowWait = calls.findIndex((e) => e === '!!activeDocument.querySelector(".lang")');
		expect(scroll).toBeLessThan(replica);
		expect(mustShowWait).toBeGreaterThanOrEqual(0);
		expect(mustShowWait).toBeLessThan(replica);
		expect(replica).toBeLessThan(noHover);
	});

	it("fails the entry, with the reason, when the replica can't be built", async () => {
		const { deps, cdp } = isoDeps("no <select> matches .lang select");
		await expect(captureEntry(native(), deps)).rejects.toThrow(/"language-setting": no <select> matches \.lang select/);
		expect(cdp.captureSettingsWindow).not.toHaveBeenCalled();
	});
});

describe("captureEntry — agent restore read-back (review round 4, N1)", () => {
	it("warns, and doesn't fail the entry, when the restore throws but the settings read back restored", async () => {
		const warn = vi.fn();
		const deps = makeDeps({ warn });
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((e: string) => {
			if (e.includes("JSON.parse(") && e.includes("updateSettings")) return Promise.reject(new Error("disk full"));
			if (e.includes("JSON.stringify(") && e.includes(".reduce(")) return Promise.resolve('{"x":1}');
			return Promise.resolve(undefined);
		});
		await expect(captureEntry(makeEntry({ name: "a" }), deps)).resolves.toBeUndefined();
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(/"a".*disk full.*read back as restored/));
	});

	it("reads back once more when the first read-back fails", async () => {
		const warn = vi.fn();
		const deps = makeDeps({ warn });
		let readBacks = 0;
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((e: string) => {
			if (e.includes("JSON.parse(") && e.includes("updateSettings")) return Promise.reject(new Error("disk full"));
			if (e.includes("__acReadBack")) return ++readBacks === 1 ? Promise.reject(new Error("CDP evaluate: empty output from obsidian")) : Promise.resolve('{"x":1}');
			if (e.includes("JSON.stringify(") && e.includes(".reduce(")) return Promise.resolve('{"x":1}');
			return Promise.resolve(undefined);
		});
		await expect(captureEntry(makeEntry({ name: "a" }), deps)).resolves.toBeUndefined();
		expect(readBacks).toBe(2);
		expect(warn).toHaveBeenCalledTimes(1);
	});

	it("still fails the entry when both read-backs differ from the snapshot", async () => {
		const warn = vi.fn();
		const deps = makeDeps({ warn });
		let readBacks = 0;
		(deps.cdp.evaluate as ReturnType<typeof vi.fn>).mockImplementation((e: string) => {
			if (e.includes("JSON.parse(") && e.includes("updateSettings")) return Promise.reject(new Error("disk full"));
			if (e.includes("__acReadBack")) return (readBacks++, Promise.resolve('{"x":2}'));
			if (e.includes("JSON.stringify(") && e.includes(".reduce(")) return Promise.resolve('{"x":1}');
			return Promise.resolve(undefined);
		});
		await expect(captureEntry(makeEntry({ name: "a" }), deps)).rejects.toThrow(/couldn't restore the agent settings after "a": disk full/);
		expect(readBacks).toBe(2);
		expect(warn).not.toHaveBeenCalled();
	});
});
