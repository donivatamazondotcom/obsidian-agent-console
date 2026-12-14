/**
 * First-run card UI (design C § 3–§ 5): `useFirstRunCard` + `FirstRunCardView`
 * over a REAL facts store (`createFirstRunStore`) with fake probes and a fake
 * installer (R4: declared boundaries only). Assertions are on what renders
 * (titles, `<code>`, enabled/disabled buttons) and on persisted outcomes
 * (the default-agent write, the clipboard), never on internal calls (R3).
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import * as React from "react";
import {
	FirstRunCardView,
	useFirstRunCard,
	type FirstRunCardActions,
} from "../FirstRunCard";
import {
	CLAUDE,
	CODEX,
	KIRO,
	answerReady,
	flush,
	makeFakeFirstRunStore,
	warmFacts,
	type FakeFirstRunStore,
} from "../../__test_stubs__/first-run-store-fake";
import { useSyncExternalStore } from "react";

function makeActions(): FirstRunCardActions & {
	chats: string[];
	urls: string[];
	copied: string[];
	settingsOpened: number;
	tries: number;
} {
	const a = {
		chats: [] as string[],
		urls: [] as string[],
		copied: [] as string[],
		settingsOpened: 0,
		tries: 0,
		chat: (id: string) => {
			a.chats.push(id);
		},
		openSettings: () => {
			a.settingsOpened++;
		},
		openUrl: (url: string) => {
			a.urls.push(url);
		},
		copyText: async (text: string) => {
			a.copied.push(text);
		},
		tryAnyway: () => {
			a.tries++;
		},
	};
	return a;
}

function Surface(props: {
	s: FakeFirstRunStore;
	target: string;
	surface?: "tab" | "landing";
	actions: FirstRunCardActions;
	testId?: string;
}) {
	const snapshot = useSyncExternalStore(props.s.store.subscribe, props.s.store.getSnapshot);
	const { card, onAction, copied } = useFirstRunCard({
		store: props.s.store,
		getSettings: () => props.s.settings,
		snapshot,
		surface: {
			targetAgentId: props.target,
			surface: props.surface ?? "tab",
			messageCount: 0,
			sessionReachedReady: false,
		},
		actions: props.actions,
	});
	return (
		<div data-testid={props.testId ?? "surface"}>
			{card ? (
				<FirstRunCardView card={card} onAction={onAction} copied={copied} />
			) : (
				<span>no card</span>
			)}
		</div>
	);
}

afterEach(cleanup);

const button = (root: HTMLElement, name: string | RegExp) =>
	within(root).getByRole("button", { name });

describe("FirstRunCardView rendering", () => {
	it("row 3: title, body with the CLI as code, real buttons, body polite (T2 UI)", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CLAUDE] });
		await warmFacts(s, []);
		const { container } = render(<Surface s={s} target={CLAUDE} actions={makeActions()} />);
		await flush();
		expect(screen.getByText("Set up Claude Code")).toBeTruthy();
		const code = container.querySelector(".agent-client-first-run-body code");
		expect(code?.textContent).toBe("claude");
		const body = container.querySelector(".agent-client-first-run-body");
		expect(body?.getAttribute("aria-live")).toBe("polite");
		const primary = button(container, "Add connector");
		expect(primary.tagName).toBe("BUTTON");
		expect((primary as HTMLButtonElement).disabled).toBe(false);
		expect(button(container, "Copy command").tagName).toBe("BUTTON");
		expect(button(container, "Try starting Claude Code anyway")).toBeTruthy();
		expect(button(container, "Use another agent")).toBeTruthy();
	});

	it("a long path breaks only after a slash, and reads unchanged (row 6b)", async () => {
		const path = "/Users/someone/.local/share/mise/installs/node/lts/bin/claude-agent-acp";
		const s = makeFakeFirstRunStore(
			{},
			{ pathMissing: new Map([[CLAUDE, { configured: path, defaultResolves: false }]]) },
		);
		await warmFacts(s, []);
		const { container } = render(<Surface s={s} target={CLAUDE} actions={makeActions()} />);
		await flush();
		const code = container.querySelector(".agent-client-first-run-body code") as HTMLElement;
		expect(code.textContent).toBe(path);
		const breaks = code.querySelectorAll("wbr");
		expect(breaks.length).toBe(path.split("/").length - 1);
		for (const wbr of Array.from(breaks)) expect(wbr.previousSibling?.textContent?.endsWith("/")).toBe(true);
	});

	it("links sit on their own row after the primary, with a dot between each pair that screen readers skip", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CLAUDE] });
		await warmFacts(s, []);
		const { container } = render(<Surface s={s} target={CLAUDE} actions={makeActions()} />);
		await flush();
		const actions = container.querySelector(".agent-client-first-run-actions") as HTMLElement;
		const rows = Array.from(actions.children);
		expect(rows).toHaveLength(2);
		expect(rows[0].querySelector(".agent-client-first-run-primary")?.textContent).toBe("Add connector");
		const links = rows[1].querySelectorAll(".agent-client-first-run-link");
		expect(Array.from(links).map((l) => l.textContent)).toEqual([
			"Copy command",
			"Try starting Claude Code anyway",
			"Use another agent",
		]);
		const seps = rows[1].querySelectorAll(".agent-client-first-run-sep");
		expect(seps).toHaveLength(2);
		for (const sep of Array.from(seps)) {
			expect(sep.getAttribute("aria-hidden")).toBe("true");
			expect(sep.textContent).toBe("·");
			// The dot wraps with the link after it, so it never ends a line alone.
			const group = sep.parentElement as HTMLElement;
			expect(group.classList.contains("agent-client-first-run-link-group")).toBe(true);
			expect(group.firstElementChild).toBe(sep);
			expect(sep.nextElementSibling?.classList.contains("agent-client-first-run-link")).toBe(true);
		}
		// The first link stands alone; later links each carry their dot.
		expect(links[0].parentElement).toBe(rows[1]);
	});

	it("row 4 says the agent installs in one step and makes no sign-in claim (probe A9)", async () => {
		const s = makeFakeFirstRunStore({}, {});
		await warmFacts(s, []);
		const { container } = render(<Surface s={s} target={CLAUDE} actions={makeActions()} />);
		await flush();
		const body = container.querySelector(".agent-client-first-run-body")?.textContent;
		expect(body).toBe("Claude Code installs in one step.");
	});

	it("the landing has no Try starting <Target> anyway", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CLAUDE] });
		await warmFacts(s, []);
		const { container } = render(
			<Surface s={s} target={CLAUDE} surface="landing" actions={makeActions()} />,
		);
		await flush();
		expect(button(container, "Add connector")).toBeTruthy();
		expect(within(container).queryByRole("button", { name: /anyway/ })).toBeNull();
	});

	it("Checking for agents… while the rest of the facts are pending: no buttons", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CLAUDE] });
		act(() => {
			void s.store.detectAgents();
		});
		await answerReady(s, []);
		// `ensure` hasn't run: `ready` answered without the target, rest pending.
		const { container } = render(<Surface s={s} target={CLAUDE} actions={makeActions()} />);
		expect(screen.getByText("Checking for agents…")).toBeTruthy();
		expect(within(container).queryAllByRole("button")).toHaveLength(0);
	});
});

describe("clicks go to the plugin store", () => {
	it("Add connector: running in every surface, then checking, then no card once found (T7c)", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CLAUDE] });
		await warmFacts(s, []);
		render(
			<>
				<Surface s={s} target={CLAUDE} actions={makeActions()} testId="one" />
				<Surface s={s} target={CLAUDE} actions={makeActions()} testId="two" />
			</>,
		);
		await flush();
		const one = screen.getByTestId("one");
		const two = screen.getByTestId("two");
		fireEvent.click(button(one, "Add connector"));
		await flush();
		for (const root of [one, two]) {
			const running = button(root, "Adding connector…") as HTMLButtonElement;
			expect(running.disabled).toBe(true);
			expect(root.querySelector(".agent-client-first-run-links")).toBeNull();
			expect(within(root).queryByRole("button", { name: "Add connector" })).toBeNull();
		}
		expect(s.installs).toHaveLength(1);

		await act(async () => {
			s.installs[0].d.resolve({ ok: true, exitCode: 0 });
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		for (const root of [one, two]) {
			expect((button(root, "Checking…") as HTMLButtonElement).disabled).toBe(true);
		}
		await answerReady(s, [CLAUDE]);
		expect(within(one).getByText("no card")).toBeTruthy();
		expect(within(two).getByText("no card")).toBeTruthy();
	});

	it("Add connector that still can't be reached shows the unreachable card at once, not after another probe round (M1)", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CLAUDE] });
		await warmFacts(s, [KIRO]);
		const { container } = render(<Surface s={s} target={CLAUDE} actions={makeActions()} />);
		await flush();
		fireEvent.click(button(container, "Set up Claude Code"));
		fireEvent.click(button(container, "Add connector"));
		await act(async () => {
			s.installs[0].d.resolve({ ok: true, exitCode: 0 });
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		// The post-setup `ready` answers without Claude Code; nothing else
		// has answered for this epoch yet.
		await answerReady(s, [KIRO]);
		expect(screen.getByText("Claude Code still isn't reachable")).toBeTruthy();
		expect(button(container, "Open settings")).toBeTruthy();
	});

	it("a foreign clear while Add connector runs keeps the running card (M1)", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CLAUDE] });
		await warmFacts(s, []);
		const { container } = render(<Surface s={s} target={CLAUDE} actions={makeActions()} />);
		await flush();
		fireEvent.click(button(container, "Add connector"));
		await flush();
		act(() => s.store.clear());
		await answerReady(s, []);
		expect((button(container, "Adding connector…") as HTMLButtonElement).disabled).toBe(true);
	});

	it("an unreachable built-in with no command set says so, never naming its id as a command (L3)", async () => {
		const s = makeFakeFirstRunStore(
			{},
			{ cliOnly: [CLAUDE] },
		);
		s.settings.claude = { ...s.settings.claude, command: "" };
		await warmFacts(s, []);
		const { container } = render(<Surface s={s} target={CLAUDE} actions={makeActions()} />);
		await flush();
		fireEvent.click(button(container, "Add connector"));
		await act(async () => {
			s.installs[0].d.resolve({ ok: true, exitCode: 0 });
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		await answerReady(s, []);
		expect(screen.getByText("Claude Code still isn't reachable")).toBeTruthy();
		expect(screen.getByText("Claude Code has no command set in settings.")).toBeTruthy();
		expect(container.querySelector(".agent-client-first-run-body code")).toBeNull();
		expect(container.textContent).not.toContain(CLAUDE);
	});

	it("row 2: Chat with <Found> makes it the default once, notifies once, and starts the chat", async () => {
		const s = makeFakeFirstRunStore();
		await warmFacts(s, [KIRO]);
		const actions = makeActions();
		const { container } = render(<Surface s={s} target={CLAUDE} actions={actions} />);
		await flush();
		expect(screen.getByText("Claude Code isn't set up")).toBeTruthy();
		fireEvent.click(button(container, "Chat with Kiro CLI"));
		await flush();
		expect(actions.chats).toEqual([KIRO]);
		expect(s.settings.defaultAgentId).toBe(KIRO);
		expect(s.notices).toEqual([KIRO]);
	});

	it("Set up <Target> shows the target's own step in place", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CLAUDE] });
		await warmFacts(s, [KIRO]);
		const { container } = render(<Surface s={s} target={CLAUDE} actions={makeActions()} />);
		await flush();
		fireEvent.click(button(container, "Set up Claude Code"));
		expect(button(container, "Add connector")).toBeTruthy();
	});

	it("Use another agent: chooser rows with facts; picking one shows its card; Back returns", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CODEX] });
		await warmFacts(s, [KIRO]);
		const { container } = render(<Surface s={s} target={CLAUDE} actions={makeActions()} />);
		await flush();
		fireEvent.click(button(container, "Use another agent"));
		const kiroRow = button(container, /Kiro CLI/);
		expect(kiroRow.textContent).toContain("Found");
		expect(button(container, /Codex/).textContent).toContain("codex");

		fireEvent.click(kiroRow);
		expect(screen.getByText("Use Kiro CLI")).toBeTruthy();
		expect(button(container, "Chat with Kiro CLI")).toBeTruthy();
		expect(container.querySelectorAll(".agent-client-first-run-sep")).toHaveLength(0);

		fireEvent.click(button(container, "Back"));
		expect(button(container, /Codex/)).toBeTruthy();
		fireEvent.click(button(container, "Back"));
		expect(screen.getByText("Claude Code isn't set up")).toBeTruthy();
	});

	it("Copy command copies the install command and says Copied", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CLAUDE] });
		await warmFacts(s, []);
		const actions = makeActions();
		const { container } = render(<Surface s={s} target={CLAUDE} actions={actions} />);
		await flush();
		fireEvent.click(button(container, "Copy command"));
		await flush();
		expect(actions.copied).toHaveLength(1);
		expect(actions.copied[0]).toMatch(/^npm install -g /);
		expect(button(container, "Copied")).toBeTruthy();
	});

	it("row 5: Open setup guide opens the agent's setup page; Re-detect starts a fresh probe", async () => {
		const s = makeFakeFirstRunStore({ defaultAgentId: KIRO }, { node: false });
		await warmFacts(s, []);
		const actions = makeActions();
		const { container } = render(<Surface s={s} target={KIRO} actions={actions} />);
		await flush();
		fireEvent.click(button(container, "Open setup guide"));
		expect(actions.urls).toHaveLength(1);
		expect(actions.urls[0]).toContain("kiro-cli");
		const before = s.readyCalls.length;
		fireEvent.click(button(container, "Re-detect"));
		await flush();
		expect(s.readyCalls.length).toBe(before + 1);
	});

	it("Try starting <Target> anyway calls the tab's explicit start", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CLAUDE] });
		await warmFacts(s, []);
		const actions = makeActions();
		const { container } = render(<Surface s={s} target={CLAUDE} actions={actions} />);
		await flush();
		fireEvent.click(button(container, "Try starting Claude Code anyway"));
		expect(actions.tries).toBe(1);
	});

	it("the view resets when the target agent changes", async () => {
		const s = makeFakeFirstRunStore({}, { cliOnly: [CLAUDE, CODEX] });
		await warmFacts(s, [KIRO]);
		const actions = makeActions();
		const { container, rerender } = render(
			<Surface s={s} target={CLAUDE} actions={actions} />,
		);
		await flush();
		fireEvent.click(button(container, "Use another agent"));
		expect(within(container).queryByText("Claude Code isn't set up")).toBeNull();
		rerender(<Surface s={s} target={CODEX} actions={actions} />);
		expect(screen.getByText("Codex isn't set up")).toBeTruthy();
	});
});
