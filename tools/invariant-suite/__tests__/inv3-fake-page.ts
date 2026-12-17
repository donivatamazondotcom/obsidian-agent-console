/**
 * Test helper for INV-3 (I428): a fake Cdp whose evaluate runs the real page
 * script against a stubbed `window.app`.
 */
import { runInNewContext } from "node:vm";
import type { Cdp } from "../../screenshots/lib/cdp";

export interface PageStub {
	savedSessions: Record<string, unknown>[];
	files: string[];
	perLeafTabStates?: { tabs: Record<string, unknown>[] }[];
}

/** A fake Cdp whose evaluate runs the expression against a stubbed app. */
export function fakeCdp(stub: PageStub): Cdp {
	const dir = ".obsidian/plugins/agent-console/sessions";
	const window = {
		app: {
			vault: {
				configDir: ".obsidian",
				adapter: {
					list: async (path: string) => {
						if (path !== dir) throw new Error(`unexpected list ${path}`);
						return { files: stub.files.map((f) => `${dir}/${f}`), folders: [] };
					},
				},
			},
			plugins: {
				plugins: {
					"agent-console": {
						settings: {
							savedSessions: stub.savedSessions,
							perLeafTabStates: stub.perLeafTabStates ?? [],
						},
					},
				},
			},
		},
	};
	const fake = {
		evaluate: async (expression: string) =>
			await runInNewContext(expression, { window, JSON, Set }),
	};
	return fake as unknown as Cdp;
}
