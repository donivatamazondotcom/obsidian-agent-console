/**
 * I479 / I480 / I481: one control for Kiro session tools.
 *
 * - T3 `deriveComposerPickers` hides Cloud sessions while it is off and shows
 *   it when the session reports it on.
 * - T3b `configOptionHeading` names options that aren't mode, model or effort.
 * - T4 `sessionToolOn` prefers the session's own option over `statedTools`.
 * - T6/T6b/T6c `conductorOffered` needs all four switches and a Conductor
 *   option.
 * - T8 `statedToolsSendHelperBlock` (the Settings preview) follows § 5.
 * - T10 a released tab's own tools survive into its fallback session
 *   (`livePicksOf` + `overlayPicks` + `overlaySessionTools`).
 * - `sessionToolKeyForConfigId` and `rememberSessionToolPick` (T1's writer).
 *
 * Seam (R2): the public pure resolvers. Expected values are written out (R5).
 */
import { describe, it, expect } from "vitest";
import {
	conductorOffered,
	overlaySessionTools,
	rememberSessionToolPick,
	sendsHelperBlock,
	sessionToolKeyForConfigId,
	sessionToolOn,
	statedToolsSendHelperBlock,
} from "../session-helpers";
import { livePicksOf, overlayPicks } from "../session-state";
import {
	configOptionHeading,
	deriveComposerPickers,
} from "../../resolvers/composer-pickers";
import type { SessionConfigOption } from "../../types/session";
import type { AgentClientPluginSettings } from "../../plugin";

function onOff(id: string, value: "on" | "off", name = id): SessionConfigOption {
	return {
		id,
		name,
		type: "select",
		currentValue: value,
		options: [
			{ value: "on", name: "On" },
			{ value: "off", name: "Off" },
		],
	} as SessionConfigOption;
}

const ALL_FOUR_ON = [
	onOff("sessionToolsConductor", "on"),
	onOff("sessionToolsAwareness", "on"),
	onOff("sessionToolsLocal", "on"),
	onOff("sessionToolsMessaging", "on"),
];

describe("deriveComposerPickers hides Cloud sessions while off (T3)", () => {
	const input = (cloud: "on" | "off") => ({
		configOptions: [onOff("sessionToolsLocal", "on"), onOff("sessionToolsCloud", cloud)],
		canChangeMode: true,
		canChangeModel: true,
	});

	it("leaves Cloud sessions out when it is off", () => {
		const p = deriveComposerPickers(input("off"));
		expect(p.source === "config" && p.shown.map((o) => o.id)).toEqual(["sessionToolsLocal"]);
	});

	it("shows Cloud sessions when the session reports it on, so it can be turned off", () => {
		const p = deriveComposerPickers(input("on"));
		expect(p.source === "config" && p.shown.map((o) => o.id)).toEqual([
			"sessionToolsLocal",
			"sessionToolsCloud",
		]);
	});
});

describe("configOptionHeading (T3b)", () => {
	it("names an option that isn't mode, model or effort", () => {
		expect(
			configOptionHeading({ id: "sessionToolsLocal", category: null, name: "Local sessions" }),
		).toBe("Local sessions");
		expect(configOptionHeading({ id: "thinking", category: "thinking", name: "Thinking" })).toBe(
			"Thinking",
		);
	});

	it("is null for mode, model and effort, by category or by id", () => {
		expect(configOptionHeading({ id: "mode", category: "mode", name: "Mode" })).toBeNull();
		expect(configOptionHeading({ id: "model", category: null, name: "Model" })).toBeNull();
		expect(
			configOptionHeading({ id: "effortLevel", category: "thought_level", name: "Effort" }),
		).toBeNull();
	});
});

describe("sessionToolOn (T4)", () => {
	it("prefers the session's own option over what was stated", () => {
		expect(
			sessionToolOn(
				{ configOptions: [onOff("sessionToolsLocal", "off")], statedTools: { local: true } },
				"local",
			),
		).toBe(false);
		expect(
			sessionToolOn(
				{ configOptions: [onOff("sessionToolsLocal", "on")], statedTools: {} },
				"local",
			),
		).toBe(true);
	});

	it("falls back to the stated value when the session has no option for the tool", () => {
		expect(sessionToolOn({ configOptions: [], statedTools: { local: true } }, "local")).toBe(true);
		expect(sessionToolOn({ configOptions: undefined, statedTools: undefined }, "local")).toBe(
			false,
		);
	});
});

describe("conductorOffered and the helper block (T6, T6b, T6c)", () => {
	it("T6: all four on offers Conductor, so the block is left out", () => {
		const session = { configOptions: ALL_FOUR_ON, statedTools: undefined };
		expect(conductorOffered(session)).toBe(true);
		expect(sendsHelperBlock(session, false)).toBe(false);
	});

	it("T6b: Conductor on with Session messaging off doesn't offer it, so the block stays", () => {
		const session = {
			configOptions: [
				onOff("sessionToolsConductor", "on"),
				onOff("sessionToolsAwareness", "on"),
				onOff("sessionToolsLocal", "on"),
				onOff("sessionToolsMessaging", "off"),
			],
			statedTools: undefined,
		};
		expect(conductorOffered(session)).toBe(false);
		expect(sendsHelperBlock(session, false)).toBe(true);
	});

	it("T6c: no Conductor option, all four stated on: the block stays", () => {
		const session = {
			configOptions: undefined,
			statedTools: { conductor: true, awareness: true, local: true, messaging: true },
		};
		expect(conductorOffered(session)).toBe(false);
		expect(sendsHelperBlock(session, false)).toBe(true);
	});

	it("a helper tab never gets the block", () => {
		expect(
			sendsHelperBlock({ configOptions: [onOff("sessionToolsLocal", "on")], statedTools: undefined }, true),
		).toBe(false);
	});
});

describe("statedToolsSendHelperBlock: the Settings preview follows § 5 (T8)", () => {
	it("local on counts; all four on (Conductor offered) doesn't; local off doesn't", () => {
		expect(statedToolsSendHelperBlock({ local: true })).toBe(true);
		expect(
			statedToolsSendHelperBlock({ local: true, awareness: true, messaging: true, conductor: true }),
		).toBe(false);
		expect(statedToolsSendHelperBlock({ local: true, conductor: true })).toBe(true);
		expect(statedToolsSendHelperBlock({})).toBe(false);
	});
});

describe("a released tab's own tools survive into its fallback session (T10)", () => {
	it("livePicksOf captures the four tools from the session's options", () => {
		const picks = livePicksOf({
			configOptions: [
				onOff("sessionToolsLocal", "off"),
				onOff("sessionToolsAwareness", "on"),
				onOff("sessionToolsCloud", "on"),
			],
			modes: undefined,
			models: undefined,
		});
		expect(picks.sessionTools).toEqual({ local: false, awareness: true });
	});

	it("a released local off removes local from the agent's remembered on", () => {
		const released = overlayPicks({}, { sessionTools: { local: false } });
		expect(overlaySessionTools({ local: true }, released.sessionTools)).toEqual({});
	});

	it("a released on adds the tool; no released tools leaves the agent's", () => {
		expect(overlaySessionTools({ local: true }, { messaging: true })).toEqual({
			local: true,
			messaging: true,
		});
		expect(overlaySessionTools({ local: true }, undefined)).toEqual({ local: true });
	});
});

describe("remembering a composer pick (T1's writer)", () => {
	const settings = {
		kiro: { id: "kiro", kiroSessionTools: { awareness: true } },
		customAgents: [
			{ id: "my-kiro", command: "kiro-cli" },
			{ id: "other", command: "my-agent" },
		],
	} as unknown as Pick<AgentClientPluginSettings, "kiro" | "customAgents">;

	it("maps Kiro's config-option ids to the remembered keys, and nothing else", () => {
		expect(sessionToolKeyForConfigId("sessionToolsLocal")).toBe("local");
		expect(sessionToolKeyForConfigId("sessionToolsConductor")).toBe("conductor");
		expect(sessionToolKeyForConfigId("sessionToolsCloud")).toBeUndefined();
		expect(sessionToolKeyForConfigId("model")).toBeUndefined();
	});

	it("writes the built-in Kiro agent's tools, keeping its other keys", () => {
		expect(rememberSessionToolPick(settings, "kiro", "local", false)).toEqual({
			kiro: { id: "kiro", kiroSessionTools: { awareness: true, local: false } },
		});
	});

	it("writes a custom kiro-cli agent's tools, and nothing for another agent", () => {
		expect(rememberSessionToolPick(settings, "my-kiro", "conductor", true)).toEqual({
			customAgents: [
				{ id: "my-kiro", command: "kiro-cli", kiroSessionTools: { conductor: true } },
				{ id: "other", command: "my-agent" },
			],
		});
		expect(rememberSessionToolPick(settings, "other", "local", true)).toBeNull();
		expect(rememberSessionToolPick(settings, "claude", "local", true)).toBeNull();
	});
});
