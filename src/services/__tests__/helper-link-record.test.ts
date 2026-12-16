/**
 * b3 delta-3 §12 Counting links (T39b): both branches of the link handler
 * write through `writeHelperLinkRecord` to a real SessionStore. An attach in
 * place raises `helperLinks`, so a cleared row shows again and the next
 * status block lists the helper; a tab release alone changes neither.
 */
import { describe, expect, it } from "vitest";

import { SessionStore, type SessionStorePort } from "../session-store";
import { helperLinkRecordWrite, writeHelperLinkRecord } from "../helper-link-record";
import { AcpClient } from "../../acp/acp-client";
import { isHelperRowHidden } from "../session-record";
import { deriveEarlierHelpers, selectHelperStatusList } from "../../resolvers/helper-tray";
import type { SavedSessionInfo } from "../../types/session";

function memoryPort(initial: SavedSessionInfo[] = []) {
	let records = [...initial];
	const port: SessionStorePort = {
		getSavedSessions: () => records,
		saveSession: async (info) => {
			records = [...records.filter((r) => r.recordId !== info.recordId), info];
		},
	};
	return { port, get records() { return records; } };
}

const chat: SavedSessionInfo = {
	recordId: "chat",
	sessionId: "P",
	agentId: "kiro",
	cwd: "/vault",
	title: "Parent",
	createdAt: "2026-12-16T09:00:00.000Z",
	updatedAt: "2026-12-16T09:00:00.000Z",
};

const statusIds = (records: SavedSessionInfo[]) =>
	selectHelperStatusList(
		deriveEarlierHelpers({ chatSessionId: "P", chatRecordId: "chat", savedSessions: records, liveIds: [] }),
		() => false,
	).map((h) => h.sessionId);

describe("writeHelperLinkRecord (T39b)", () => {
	it("no holder: creates the record through recordHelperLink", async () => {
		const mem = memoryPort([chat]);
		const store = new SessionStore(mem.port);
		await writeHelperLinkRecord(store, {
			kind: "no-holder",
			helperId: "h",
			parentSessionId: "P",
			agentId: "kiro",
			cwd: "/vault",
			title: "Helper of Parent",
		});
		expect(mem.records.find((r) => r.sessionId === "h")).toMatchObject({
			helperOf: "P",
			helperLinks: 1,
			helperStale: 1,
		});
	});

	it("attach in place after Clear and a noted block: the row shows again and the block lists it again; a release alone doesn't", async () => {
		const mem = memoryPort([chat]);
		const store = new SessionStore(mem.port);
		await writeHelperLinkRecord(store, {
			kind: "no-holder",
			helperId: "h",
			parentSessionId: "P",
			agentId: "kiro",
			cwd: "/vault",
			title: "H",
		});
		await store.hideHelperRow("h");
		await store.markHelperEndsNoted([{ sessionId: "h", links: 1 }]);
		const h = () => mem.records.find((r) => r.sessionId === "h")!;
		expect(isHelperRowHidden(h())).toBe(true);
		expect(statusIds(mem.records)).toEqual([]);

		await store.markHelperStale("h");
		expect(isHelperRowHidden(h())).toBe(true);
		expect(statusIds(mem.records)).toEqual([]);

		await writeHelperLinkRecord(store, { kind: "attach-in-place", helperId: "h", parentSessionId: "P" });
		expect(h().helperLinks).toBe(2);
		expect(isHelperRowHidden(h())).toBe(false);
		expect(statusIds(mem.records)).toEqual(["h"]);
	});
});

describe("helperLinkRecordWrite maps ChatView's link plan (review r1 M1)", () => {
	const link = { helperId: "h", parentSessionId: "P", agentId: "kiro", cwd: "/v", title: "T" };
	it("an attach in place counts the link", () => {
		expect(helperLinkRecordWrite("attach-in-place", link)).toEqual({
			kind: "attach-in-place",
			helperId: "h",
			parentSessionId: "P",
		});
	});
	it("any other plan records the helper", () => {
		expect(helperLinkRecordWrite("record", link)).toEqual({ kind: "no-holder", ...link });
	});
});

describe("getProcessHelperIds reads the process that runs the tab (T41c attached)", () => {
	it("an attached client reads its parent's registry; an owner reads its own", () => {
		const parent = { getHelperRows: () => [{ sessionId: "a" }, { sessionId: "b" }] };
		const attached = { attachedTo: parent, getHelperRows: () => [] as { sessionId: string }[] };
		const owner = { attachedTo: null, getHelperRows: () => [{ sessionId: "z" }] };
		const fn = AcpClient.prototype.getProcessHelperIds;
		expect(fn.call(attached as unknown as AcpClient)).toEqual(["a", "b"]);
		expect(fn.call(owner as unknown as AcpClient)).toEqual(["z"]);
	});
});
