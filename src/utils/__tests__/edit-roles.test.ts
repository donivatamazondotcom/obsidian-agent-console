/**
 * edit-roles — the Electron boundary for the composer menu
 * ([[Agent Console Paste and Go]]).
 */
import { describe, expect, it, vi } from "vitest";
import { runEditRole, readSystemClipboardText } from "../edit-roles";

function winWith(wc: Record<string, () => void> | null): Window {
	return {
		electron: wc
			? { remote: { getCurrentWebContents: () => wc } }
			: undefined,
	} as unknown as Window;
}

describe("runEditRole", () => {
	it("calls the role on the window's own webContents", () => {
		const wc = {
			cut: vi.fn(),
			copy: vi.fn(),
			paste: vi.fn(),
			pasteAndMatchStyle: vi.fn(),
			showDefinitionForSelection: vi.fn(),
		};
		expect(runEditRole(winWith(wc), "paste")).toBe(true);
		expect(wc.paste).toHaveBeenCalledTimes(1);
		expect(runEditRole(winWith(wc), "pasteAndMatchStyle")).toBe(true);
		expect(wc.pasteAndMatchStyle).toHaveBeenCalledTimes(1);
		expect(wc.cut).not.toHaveBeenCalled();
	});

	it("returns false when the window has no electron handle", () => {
		expect(runEditRole(winWith(null), "copy")).toBe(false);
	});

	it("returns false when the call throws", () => {
		const wc = {
			copy: () => {
				throw new Error("destroyed");
			},
		};
		expect(runEditRole(winWith(wc), "copy")).toBe(false);
	});
});

describe("readSystemClipboardText", () => {
	it("returns Electron's clipboard text", () => {
		expect(
			readSystemClipboardText(() => ({
				remote: { clipboard: { readText: () => "from electron" } },
			})),
		).toBe("from electron");
	});
	it("null when remote is missing", () => {
		expect(readSystemClipboardText(() => ({}))).toBeNull();
	});
	it("null when loading electron or reading throws (T15)", () => {
		expect(
			readSystemClipboardText(() => {
				throw new Error("no electron");
			}),
		).toBeNull();
		expect(
			readSystemClipboardText(() => ({
				remote: {
					clipboard: {
						readText: () => {
							throw new Error("ipc");
						},
					},
				},
			})),
		).toBeNull();
	});
});
