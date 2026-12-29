/**
 * I544 P5 option (a) item 5: every sentence whose meaning changed got a new
 * key, and the old keys are gone from every catalog, so zh, ja and ko users
 * aren't left with the old "Auto-allow doesn't cover Kiro" text (catalogs
 * fall back to English per key).
 */
import { describe, expect, it } from "vitest";

import { en } from "../en";
import { ja } from "../ja";
import { ko } from "../ko";
import { zh } from "../zh";

const RETIRED = [
	"chat.permission.kiroHint.reason",
	"settings.permissionPrompts.kiroDesc",
	"chat.composer.autoAllowTooltip",
	"notices.autoAllowCarriedOver",
	"notices.autoAllowCarriedOverList",
	"notices.autoAllowCarriedOverMore",
	"settings.agentAutoAllow.name",
	"settings.agentAutoAllow.desc",
];

describe("I544 P5: retired Auto-allow keys", () => {
	it.each([
		["en", en as Record<string, unknown>],
		["zh", zh() as Record<string, unknown>],
		["ja", ja() as Record<string, unknown>],
		["ko", ko() as Record<string, unknown>],
	])("are absent from %s", (_name, catalog) => {
		for (const key of RETIRED) expect(catalog[key]).toBeUndefined();
	});
});
