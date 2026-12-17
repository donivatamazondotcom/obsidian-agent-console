/**
 * isolatedStudioKind, registryEntryFor and closeAwareTransport: the pieces the
 * invariant suite uses to reach an isolated studio (I425). No processes, git
 * or real HOME: every row runs on a temp studios root with an injected
 * registry.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { closeAwareTransport, isolatedStudioKind, registryEntryFor } from "../st";

let root: string;
const wt = "wt1";
const studio = (): string => path.join(root, `ST-${wt}`);

function makeStudio(opts: { marker?: boolean } = {}): void {
	const plug = path.join(studio(), ".obsidian", "plugins", "agent-console");
	mkdirSync(plug, { recursive: true });
	writeFileSync(path.join(studio(), ".obsidian", "app.json"), "{}");
	if (opts.marker) writeFileSync(path.join(plug, "data.json"), JSON.stringify({ agentEnv: [{ key: "AC_SMOKE_RUN", value: "st-wt1" }] }));
}
function makeState(): void {
	const inst = path.join(root, ".instances", `ST-${wt}`);
	mkdirSync(inst, { recursive: true });
	writeFileSync(path.join(inst, "state.json"), "{}");
}

beforeEach(() => {
	root = mkdtempSync(path.join(tmpdir(), "st-kind-"));
});
afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("isolatedStudioKind", () => {
	it("state.json present → state", () => {
		makeStudio();
		makeState();
		expect(isolatedStudioKind(wt, { studiosRoot: root, readRegistry: () => ({}) }).kind).toBe("state");
	});
	it("no studio dir → none", () => {
		expect(isolatedStudioKind(wt, { studiosRoot: root, readRegistry: () => ({}) }).kind).toBe("none");
	});
	it("no studio dir but a dead registration → none (checked before the registry)", () => {
		const reg = { a: { path: studio() } };
		expect(isolatedStudioKind(wt, { studiosRoot: root, readRegistry: () => reg }).kind).toBe("none");
	});
	it("marker without state → isolated-down (marker signal)", () => {
		makeStudio({ marker: true });
		const r = isolatedStudioKind(wt, { studiosRoot: root, readRegistry: () => ({ a: { path: studio() } }) });
		expect(r).toEqual({ kind: "isolated-down", signal: "marker" });
	});
	it("after a clean st down: dir, no state, no marker, not registered → isolated-down (unregistered signal)", () => {
		makeStudio();
		expect(isolatedStudioKind(wt, { studiosRoot: root, readRegistry: () => ({}) })).toEqual({ kind: "isolated-down", signal: "unregistered" });
	});
	it("registered by path → registered", () => {
		makeStudio();
		expect(isolatedStudioKind(wt, { studiosRoot: root, readRegistry: () => ({ a: { path: studio() } }) }).kind).toBe("registered");
	});
	it("registered by the realpath of a symlinked studios root → registered", () => {
		makeStudio();
		const link = path.join(mkdtempSync(path.join(tmpdir(), "st-link-")), "studios");
		symlinkSync(root, link);
		const reg = { a: { path: realpathSync(studio()) } };
		expect(isolatedStudioKind(wt, { studiosRoot: link, readRegistry: () => reg }).kind).toBe("registered");
		rmSync(path.dirname(link), { recursive: true, force: true });
	});
	it("registry unreadable (null) → registered, the unregistered signal is skipped", () => {
		makeStudio();
		expect(isolatedStudioKind(wt, { studiosRoot: root, readRegistry: () => null }).kind).toBe("registered");
	});
	it("studio with no config dir → no marker, no throw", () => {
		mkdirSync(studio(), { recursive: true });
		expect(isolatedStudioKind(wt, { studiosRoot: root, readRegistry: () => ({}) }).kind).toBe("isolated-down");
	});
});

describe("registryEntryFor", () => {
	it("matches path or realpath, else null", () => {
		makeStudio();
		expect(registryEntryFor(studio(), { a: { path: studio(), open: true } })).toEqual({ path: studio(), open: true });
		expect(registryEntryFor(studio(), { a: { path: "/elsewhere" } })).toBeNull();
	});
});

describe("closeAwareTransport", () => {
	function fakeConn() {
		let onClose: (() => void) | null = null;
		const conn = {
			send: vi.fn((_m: string, _p: Record<string, unknown>) => new Promise<unknown>(() => {})), // never resolves, like a dropped frame
			onClose: (cb: () => void) => {
				onClose = cb;
			},
			close: vi.fn(() => onClose?.()),
		};
		return { conn, fire: () => onClose?.() };
	}
	it("forwards sends while open", async () => {
		const { conn } = fakeConn();
		conn.send.mockResolvedValueOnce({ ok: 1 });
		const t = closeAwareTransport(conn);
		await expect(t.transport.send("Runtime.evaluate", {})).resolves.toEqual({ ok: 1 });
	});
	it("rejects at once after the far end closes (no 60 s wait)", async () => {
		const { conn, fire } = fakeConn();
		const t = closeAwareTransport(conn);
		fire();
		await expect(t.transport.send("Runtime.evaluate", {})).rejects.toThrow("CDP connection closed");
		expect(conn.send).not.toHaveBeenCalled();
	});
	it("rejects at once after our own close()", async () => {
		const { conn } = fakeConn();
		const t = closeAwareTransport(conn);
		t.close();
		await expect(t.transport.send("Runtime.evaluate", {})).rejects.toThrow("CDP connection closed");
		expect(conn.send).not.toHaveBeenCalled();
	});
});
