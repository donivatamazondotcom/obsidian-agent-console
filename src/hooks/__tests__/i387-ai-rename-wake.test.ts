/**
 * I387 — Rename with AI on an asleep tab starts the agent through the lazy
 * owner, then asks for the title.
 *
 * Seam: the real `useLazySession` (with the real `useTabSessionState`
 * machine) composed with the production `runAiRename` and the production
 * `buildAiRenameDeps` ChatPanel calls, so the shipped wiring is the tested
 * wiring. The deps are built ONCE (as ChatPanel builds them in an effect)
 * and called after later renders.
 * Faked: only the ACP boundary — the session callbacks and the side-title
 * port (R2, R4). The assertions sit on that boundary: what reaches
 * `requestSideTitle`, and which session calls ran (R3). Expected values are
 * literals (R5).
 *
 * Spec: [[I387 Rename with AI fails on an asleep tab]].
 */
import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
	useLazySession,
	type UseLazySessionApi,
	type UseLazySessionOptions,
} from "../useLazySession";
import {
	buildAiRenameDeps,
	buildTitleExcerpt,
	runAiRename,
	type AiRenameDeps,
} from "../../services/ai-title-service";
import type { ChatMessage } from "../../types/chat";

function msg(role: "user" | "assistant", text: string): ChatMessage {
	return {
		id: `${role}-${text}`,
		role,
		content: [{ type: "text", text }],
		timestamp: new Date(0),
	} as ChatMessage;
}

const TRANSCRIPT = [
	msg("user", "Plan the Q3 offsite agenda"),
	msg("assistant", "Here is a draft agenda for the offsite."),
];

/** Stands in for AcpClient: a process that is up or not, and its caps. */
function makeClient(closesSessions: boolean) {
	const client = {
		up: false,
		caps: null as { closesSessions: boolean } | null,
		start() {
			client.up = true;
			client.caps = { closesSessions };
		},
		stop() {
			client.up = false;
		},
		isInitialized: () => client.up,
		getInitializeResult: () =>
			client.caps ? { capabilities: client.caps } : null,
		requestSideTitle: vi.fn(async () => ({
			sessionId: "side-1",
			text: "Q3 offsite agenda",
		})),
	};
	return client;
}

type Client = ReturnType<typeof makeClient>;

function makeOptions(
	client: Client,
	overrides: Partial<UseLazySessionOptions> = {},
): UseLazySessionOptions {
	return {
		acquireNewSession: vi.fn(async () => {
			client.start();
			return { ok: true as const, sessionId: "s1" };
		}),
		loadExistingSession: vi.fn(async (id: string) => {
			client.start();
			return { ok: true as const, sessionId: id };
		}),
		sendPrompt: vi.fn().mockResolvedValue(undefined),
		...overrides,
	};
}

/**
 * Build the deps with the production builder ChatPanel uses, once, with the
 * lazy owner read through refs (ChatPanel's lazy*Ref pattern).
 */
function wireDeps(
	client: Client,
	lazyRef: { current: UseLazySessionApi },
	messages: ChatMessage[],
	launchCache: Record<string, { capabilities: { closesSessions: boolean } }> = {},
): AiRenameDeps {
	return buildAiRenameDeps({
		client,
		messagesRef: { current: messages },
		wakeNowRef: {
			get current() {
				return lazyRef.current.wakeNow;
			},
		},
		isAcquisitionPendingRef: {
			get current() {
				return lazyRef.current.isAcquisitionPending;
			},
		},
		agentIdRef: { current: "agent-1" },
		getLaunchCache: () => launchCache,
		resolveLaunchKey: (agentId) =>
			agentId === "agent-1" ? "agent-launch" : null,
		cwd: () => "/vault",
	});
}

function mount(options: UseLazySessionOptions) {
	const hook = renderHook(
		(props: UseLazySessionOptions) => useLazySession(props),
		{ initialProps: options },
	);
	const lazyRef = {
		get current() {
			return hook.result.current;
		},
	};
	return { hook, lazyRef };
}

describe("I387 Rename with AI wakes an asleep tab", () => {
	it("T1: a released tab reconnects on its kept id, then the title is requested", async () => {
		const client = makeClient(true);
		const options = makeOptions(client);
		const { hook, lazyRef } = mount(options);
		// Captured once, before the release — as ChatPanel registers it.
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);

		await act(async () => {
			await hook.result.current.acquireNow();
		});
		// Idle release: the lazy owner goes `released`, the process exits.
		act(() => {
			hook.result.current.release();
		});
		client.stop();
		hook.rerender(options);
		expect(hook.result.current.state).toBe("released");

		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		await act(async () => {
			result = await runAiRename(deps);
		});

		expect(options.loadExistingSession).toHaveBeenCalledWith("s1", expect.any(Function));
		expect(client.requestSideTitle).toHaveBeenCalledTimes(1);
		expect(client.requestSideTitle).toHaveBeenCalledWith(
			expect.stringContaining(buildTitleExcerpt(TRANSCRIPT) ?? "<none>"),
			"/vault",
		);
		expect(result).toEqual({
			kind: "title",
			title: "Q3 offsite agenda",
			sideSessionId: "side-1",
		});
		expect(hook.result.current.state).toBe("ready");
	});

	it("T2: a restored tab that hasn't woken loads its session, then the title is requested", async () => {
		const client = makeClient(true);
		const options = makeOptions(client, { restoredSessionId: "restored-7" });
		const { hook, lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);
		expect(hook.result.current.state).toBe("idle");

		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		await act(async () => {
			result = await runAiRename(deps);
		});

		expect(options.loadExistingSession).toHaveBeenCalledWith("restored-7", expect.any(Function));
		expect(options.acquireNewSession).not.toHaveBeenCalled();
		expect(client.requestSideTitle).toHaveBeenCalledTimes(1);
		expect(result?.kind).toBe("title");
	});
});

/** A controllable promise for an acquisition the test resolves by hand. */
function deferred<T>() {
	let resolve: (v: T) => void = () => {};
	let reject: (e: unknown) => void = () => {};
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

async function settle() {
	await act(async () => {
		for (let i = 0; i < 5; i++) await Promise.resolve();
	});
}

describe("I387 capabilities and content checks (no wasted wake)", () => {
	it("T1b: a first-ever Kiro V2 launch woken by rename is refused before any side session", async () => {
		const client = makeClient(false); // V2: no session/close
		const options = makeOptions(client, { restoredSessionId: "r1" });
		const { lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT); // empty launch cache

		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		await act(async () => {
			result = await runAiRename(deps);
		});

		expect(options.loadExistingSession).toHaveBeenCalledTimes(1);
		expect(result).toEqual({ kind: "unsupported" });
		expect(client.requestSideTitle).not.toHaveBeenCalled();
	});

	it("T2b: an eager-initialized restored tab renames directly, with no session load", async () => {
		const client = makeClient(true);
		client.start(); // Decision #10 eager initialize, no session bound
		const options = makeOptions(client, { restoredSessionId: "r1" });
		const { lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);

		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		await act(async () => {
			result = await runAiRename(deps);
		});

		expect(options.loadExistingSession).not.toHaveBeenCalled();
		expect(options.acquireNewSession).not.toHaveBeenCalled();
		expect(client.requestSideTitle).toHaveBeenCalledTimes(1);
		expect(result?.kind).toBe("title");
	});

	it("T3: a restored Kiro V2 tab after restart is refused from the launch cache without starting the agent", async () => {
		const client = makeClient(false);
		const options = makeOptions(client, { restoredSessionId: "r1" });
		const { lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT, {
			"agent-launch": { capabilities: { closesSessions: false } },
		});

		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		await act(async () => {
			result = await runAiRename(deps);
		});

		expect(result).toEqual({ kind: "unsupported" });
		expect(options.loadExistingSession).not.toHaveBeenCalled();
		expect(client.up).toBe(false);
	});

	it("T3b: a V2 cache entry under a different launch key doesn't block the wake", async () => {
		const client = makeClient(true);
		const options = makeOptions(client, { restoredSessionId: "r1" });
		const { lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT, {
			"some-other-launch": { capabilities: { closesSessions: false } },
		});

		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		await act(async () => {
			result = await runAiRename(deps);
		});

		expect(options.loadExistingSession).toHaveBeenCalledWith("r1", expect.any(Function));
		expect(result?.kind).toBe("title");
	});

	it("T4: an empty asleep tab says there's nothing to name and starts nothing", async () => {
		const client = makeClient(true);
		const options = makeOptions(client, { restoredSessionId: "r1" });
		const { lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, []);

		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		await act(async () => {
			result = await runAiRename(deps);
		});

		expect(result).toEqual({ kind: "no-content" });
		expect(options.loadExistingSession).not.toHaveBeenCalled();
		expect(options.acquireNewSession).not.toHaveBeenCalled();
	});
});

describe("I387 in-flight acquisitions", () => {
	it("T5: a rename during a first connect waits for it; one acquisition, one title request", async () => {
		const client = makeClient(true);
		const load = deferred<{ ok: true; sessionId: string }>();
		const options = makeOptions(client, {
			restoredSessionId: "r1",
			loadExistingSession: vi.fn(() => load.promise),
		});
		const { hook, lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);

		act(() => hook.result.current.onSendClick("hi"));
		expect(hook.result.current.state).toBe("connecting");

		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		let done: Promise<void> = Promise.resolve();
		act(() => {
			done = runAiRename(deps).then((r) => {
				result = r;
			});
		});
		await settle();
		expect(client.requestSideTitle).not.toHaveBeenCalled();

		await act(async () => {
			client.start();
			load.resolve({ ok: true, sessionId: "r1" });
			await done;
		});

		expect(options.loadExistingSession).toHaveBeenCalledTimes(1);
		expect(client.requestSideTitle).toHaveBeenCalledTimes(1);
		expect(result?.kind).toBe("title");
	});

	it("T6: a rename during a soft reload waits for it and requests one title", async () => {
		const client = makeClient(true);
		const options = makeOptions(client);
		const { hook, lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);
		await act(async () => {
			await hook.result.current.acquireNow();
		});
		const run = deferred<{ ok: true; sessionId: string }>();
		let reload: Promise<unknown> = Promise.resolve();
		act(() => {
			client.stop(); // the reload tears the process down
			reload = hook.result.current.reloadNow(() => run.promise);
		});

		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		let done: Promise<void> = Promise.resolve();
		act(() => {
			done = runAiRename(deps).then((r) => {
				result = r;
			});
		});
		await settle();
		expect(client.requestSideTitle).not.toHaveBeenCalled();

		await act(async () => {
			client.start();
			run.resolve({ ok: true, sessionId: "s1" });
			await reload;
			await done;
		});

		expect(options.acquireNewSession).toHaveBeenCalledTimes(1); // mount only
		expect(client.requestSideTitle).toHaveBeenCalledTimes(1);
		expect(result?.kind).toBe("title");
	});

	it("T6: a rejected soft reload reports a connect failure", async () => {
		const client = makeClient(true);
		const options = makeOptions(client);
		const { hook, lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);
		await act(async () => {
			await hook.result.current.acquireNow();
		});
		const run = deferred<{ ok: true; sessionId: string }>();
		let reload: Promise<unknown> = Promise.resolve();
		act(() => {
			client.stop();
			reload = hook.result.current.reloadNow(() => run.promise).catch(() => {});
		});
		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		let done: Promise<void> = Promise.resolve();
		act(() => {
			done = runAiRename(deps).then((r) => {
				result = r;
			});
		});
		await act(async () => {
			run.reject(new Error("load rejected"));
			await reload;
			await done;
		});
		expect(result).toEqual({ kind: "start-failed" });
		expect(client.requestSideTitle).not.toHaveBeenCalled();
	});

	it("T6: a soft reload superseded by Restart agent ends the rename silently", async () => {
		const client = makeClient(true);
		const options = makeOptions(client);
		const { hook, lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);
		await act(async () => {
			await hook.result.current.acquireNow();
		});
		const run = deferred<{ ok: true; sessionId: string }>();
		let reload: Promise<unknown> = Promise.resolve();
		act(() => {
			client.stop();
			reload = hook.result.current.reloadNow(() => run.promise);
		});
		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		let done: Promise<void> = Promise.resolve();
		act(() => {
			done = runAiRename(deps).then((r) => {
				result = r;
			});
		});
		await settle();
		act(() => hook.result.current.reset()); // Restart agent → acquireNow resets
		await act(async () => {
			run.resolve({ ok: true, sessionId: "s1" });
			await reload;
			await done;
		});
		expect(result).toEqual({ kind: "superseded" });
		expect(client.requestSideTitle).not.toHaveBeenCalled();
	});

	it("T6b: a rename during eager acquisition starts no second acquisition", async () => {
		const client = makeClient(true);
		const create = deferred<{ ok: true; sessionId: string }>();
		const options = makeOptions(client, {
			eagerAcquire: true,
			acquireNewSession: vi.fn(() => create.promise),
		});
		const { lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);
		let done: Promise<unknown> = Promise.resolve();
		act(() => {
			done = runAiRename(deps);
		});
		await act(async () => {
			client.start();
			create.resolve({ ok: true, sessionId: "s1" });
			await done;
		});
		expect(options.acquireNewSession).toHaveBeenCalledTimes(1);
		expect(client.requestSideTitle).toHaveBeenCalledTimes(1);
	});

	it("T6b: a rename during a pending typing debounce acquires once", async () => {
		vi.useFakeTimers();
		try {
			const client = makeClient(true);
			const options = makeOptions(client, { restoredSessionId: "r1" });
			const { hook, lazyRef } = mount(options);
			const deps = wireDeps(client, lazyRef, TRANSCRIPT);
			act(() => hook.result.current.onComposerChange("h"));
			expect(hook.result.current.isAcquisitionPending()).toBe(true);
			await act(async () => {
				await runAiRename(deps);
			});
			await act(async () => {
				vi.advanceTimersByTime(500);
				await Promise.resolve();
			});
			expect(options.loadExistingSession).toHaveBeenCalledTimes(1);
			expect(client.requestSideTitle).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it("T7: no settled promise is left to wait on; a live tab's rename doesn't wait", async () => {
		const client = makeClient(true);
		const options = makeOptions(client);
		const { hook, lazyRef } = mount(options);
		await act(async () => {
			await hook.result.current.acquireNow();
		});
		hook.rerender(options);
		// Bound and up: wakeNow answers at once, without a new acquisition.
		let outcome: string | undefined;
		await act(async () => {
			outcome = await lazyRef.current.wakeNow(() => client.up);
		});
		expect(outcome).toBe("ready");
		expect(options.acquireNewSession).toHaveBeenCalledTimes(1);
		expect(lazyRef.current.isAcquisitionPending()).toBe(false);
	});
});

describe("I387 supersede and failure outcomes", () => {
	it("T8: a reset (new chat / agent switch) during the wake ends silently, with no title request", async () => {
		const client = makeClient(true);
		const load = deferred<{ ok: true; sessionId: string }>();
		const options = makeOptions(client, {
			restoredSessionId: "r1",
			loadExistingSession: vi.fn(() => load.promise),
		});
		const { hook, lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);
		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		let done: Promise<void> = Promise.resolve();
		act(() => {
			done = runAiRename(deps).then((r) => {
				result = r;
			});
		});
		await settle();
		act(() => hook.result.current.reset());
		await act(async () => {
			client.start();
			load.resolve({ ok: true, sessionId: "r1" });
			await done;
		});
		expect(result).toEqual({ kind: "superseded" });
		expect(client.requestSideTitle).not.toHaveBeenCalled();
	});

	it("T9: Restart agent while the rename waits on an in-flight connect settles silently", async () => {
		const client = makeClient(true);
		const load = deferred<{ ok: true; sessionId: string }>();
		const options = makeOptions(client, {
			restoredSessionId: "r1",
			loadExistingSession: vi.fn(() => load.promise),
		});
		const { hook, lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);
		act(() => hook.result.current.onSendClick("hi"));
		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		let done: Promise<void> = Promise.resolve();
		act(() => {
			done = runAiRename(deps).then((r) => {
				result = r;
			});
		});
		await settle();
		let restart: Promise<unknown> = Promise.resolve();
		act(() => {
			restart = hook.result.current.acquireNow(); // Restart agent path
		});
		await act(async () => {
			client.start();
			load.resolve({ ok: true, sessionId: "r1" });
			await done;
			await restart;
		});
		expect(result).toEqual({ kind: "superseded" });
		expect(client.requestSideTitle).not.toHaveBeenCalled();
		expect(hook.result.current.state).toBe("ready");
	});

	it("T10: a wake whose agent fails to start reports a connect failure; the tab is in error", async () => {
		const client = makeClient(true);
		const options = makeOptions(client, {
			restoredSessionId: "r1",
			loadExistingSession: vi.fn(async () => ({
				ok: false as const,
				failure: "connect-failed",
			})) as unknown as UseLazySessionOptions["loadExistingSession"],
		});
		const { hook, lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);
		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		await act(async () => {
			result = await runAiRename(deps);
		});
		expect(result).toEqual({ kind: "start-failed" });
		expect(client.requestSideTitle).not.toHaveBeenCalled();
		expect(hook.result.current.state).toBe("error");
	});

	it("T10b: a bound tab whose agent process exited reports agent-stopped and starts nothing", async () => {
		const client = makeClient(true);
		const options = makeOptions(client);
		const { hook, lazyRef } = mount(options);
		const deps = wireDeps(client, lazyRef, TRANSCRIPT);
		await act(async () => {
			await hook.result.current.acquireNow();
		});
		hook.rerender(options);
		client.stop(); // the agent exited on its own; nothing unbinds the session
		let result: Awaited<ReturnType<typeof runAiRename>> | undefined;
		await act(async () => {
			result = await runAiRename(deps);
		});
		expect(result).toEqual({ kind: "agent-stopped" });
		expect(options.acquireNewSession).toHaveBeenCalledTimes(1);
		expect(options.loadExistingSession).not.toHaveBeenCalled();
	});
});
