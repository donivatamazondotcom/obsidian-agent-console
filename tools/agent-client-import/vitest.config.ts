import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * Config for `npm run check:agent-client-import` (I495 release check). Same
 * `obsidian` stub alias as the unit-test config, because the import adapter's
 * module graph reaches `obsidian` (i18n). Runs only the check file, which the
 * unit-test include globs don't match.
 */
export default defineConfig({
	resolve: {
		alias: {
			obsidian: path.resolve(__dirname, "../../src/__test_stubs__/obsidian.ts"),
		},
	},
	test: {
		environment: "jsdom",
		include: ["tools/agent-client-import/check-upstream.check.ts"],
		root: path.resolve(__dirname, "../.."),
		setupFiles: ["src/__test_stubs__/vitest.setup.ts"],
		reporters: ["verbose"],
		testTimeout: 120000,
	},
});
