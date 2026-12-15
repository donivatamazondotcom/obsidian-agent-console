/**
 * I400 — `plugin.ts` / `ChatView.tsx` wiring for restore after a Settings
 * plugin toggle. Source-order guard: plugin.ts has no unit harness, so this
 * pins in the shipped source that
 * - the unload snapshot is registered after the chat view, and only when the
 *   view registered (Component.unload runs callbacks newest-first, so it runs
 *   while the chat leaves still exist);
 * - onUserEnable starts the restore without awaiting it;
 * - a mounting ChatView resolves its restore through resolveMountRestore,
 *   with the pending toggle restore as a source (order tested in
 *   services/__tests__/recently-closed-stack.test.ts).
 * Behavior is covered by services/__tests__/toggle-restore.test.ts.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const plugin = readFileSync(resolve(process.cwd(), "src/plugin.ts"), "utf8");
const chatView = readFileSync(resolve(process.cwd(), "src/ui/ChatView.tsx"), "utf8");

describe("toggle restore wiring (I400)", () => {
	it("registers the unload snapshot after the chat view, gated on registration", () => {
		const reg = plugin.indexOf("const chatViewRegistered = registerChatViewSafely(");
		const gate = plugin.indexOf("if (chatViewRegistered) {", reg);
		const snap = plugin.indexOf("this.register(() => toggleRestore.snapshot())", gate);
		expect(reg).toBeGreaterThan(-1);
		expect(gate).toBeGreaterThan(reg);
		expect(snap).toBeGreaterThan(gate);
	});

	it("starts the restore from onUserEnable", () => {
		const start = plugin.indexOf("onUserEnable() {");
		expect(start).toBeGreaterThan(-1);
		const body = plugin.slice(start, plugin.indexOf("\n\t}", start));
		expect(body).toMatch(/void this\.toggleRestore\s*\?\.restore\(\)/);
	});

	it("clears pending restores on unload", () => {
		const start = plugin.indexOf("\tonunload() {");
		const body = plugin.slice(start, start + 400);
		expect(body).toContain("this.toggleRestore?.clear()");
	});

	it("resolves the mount restore through resolveMountRestore with the pending source", () => {
		const call = chatView.indexOf("resolveMountRestore({");
		expect(call).toBeGreaterThan(-1);
		const body = chatView.slice(call, chatView.indexOf("}),", call));
		expect(body).toContain("takePending: () => plugin.takePendingRestore(viewId)");
		expect(body).toContain("adoptClosed: () => plugin.adoptClosedLeaf()");
		expect(body).toContain("idMatch: readPersistedLeafState(plugin, viewId)");
		expect(body).toContain("consumeForceFresh: () => plugin.consumeForceFreshView()");
		expect(body).toContain("restoreEnabled: plugin.settings.restoreTabsOnStartup");
	});
});
