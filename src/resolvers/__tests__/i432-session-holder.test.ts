/**
 * I432: a tab that moved on no longer holds its restored session ID.
 *
 * ChatView's holder lookup and tab-state binding delegate to these two
 * functions, fed the live report map (`tabSessionIdsRef`), the restore-time
 * map (`persistedSessionIdsRef`) and each tab's client. Once a tab has
 * reported, its report is the authority; the restore snapshot stands in only
 * before the first report. The client clause is unchanged.
 */
import { describe, expect, it } from "vitest";
import {
	findSessionHolderTab,
	tabBoundSessionId,
} from "../chat-target";

type Maps = {
	reports: Map<string, string | null>;
	persisted: Map<string, string | null>;
	clients: Map<string, string | null>;
};

function maps(): Maps {
	return { reports: new Map(), persisted: new Map(), clients: new Map() };
}

function holder(m: Maps, sessionId: string, tabIds?: string[]): string | null {
	const ids = tabIds ?? [
		...new Set([...m.reports.keys(), ...m.persisted.keys(), ...m.clients.keys()]),
	];
	return findSessionHolderTab(
		sessionId,
		ids,
		m.reports,
		m.persisted,
		(id) => m.clients.get(id) ?? null,
	);
}

describe("findSessionHolderTab (I432)", () => {
	it("a restored tab that reported a new session no longer holds the old one (T29 check 4)", () => {
		const m = maps();
		m.persisted.set("E", "sess-B");
		m.reports.set("E", "sess-C");
		m.clients.set("E", "sess-C");
		expect(holder(m, "sess-B")).toBeNull();
		expect(holder(m, "sess-C")).toBe("E");
	});

	it("a restored tab that ran New chat and reported null no longer holds the old one", () => {
		const m = maps();
		m.persisted.set("E", "sess-B");
		m.reports.set("E", null);
		m.clients.set("E", null);
		expect(holder(m, "sess-B")).toBeNull();
	});

	it("a restored tab that hasn't reported yet holds its restored session", () => {
		const m = maps();
		m.persisted.set("E", "sess-B");
		expect(holder(m, "sess-B", ["E"])).toBe("E");
	});

	it("an inert restored tab that reported its restored session holds it", () => {
		const m = maps();
		m.persisted.set("E", "sess-B");
		m.reports.set("E", "sess-B");
		expect(holder(m, "sess-B")).toBe("E");
	});

	it("a fresh tab whose live session has no messages yet holds it through its client", () => {
		const m = maps();
		m.reports.set("F", null);
		m.clients.set("F", "sess-P");
		expect(holder(m, "sess-P")).toBe("F");
	});

	it("a detached tab with no messages holds its helper through its client", () => {
		const m = maps();
		m.persisted.set("D", "sess-other");
		m.reports.set("D", null);
		m.clients.set("D", "sess-H");
		expect(holder(m, "sess-H")).toBe("D");
		expect(holder(m, "sess-other")).toBeNull();
	});

	it("finds no holder for a tab with no entries, or an empty session ID", () => {
		const m = maps();
		expect(holder(m, "sess-B", ["X"])).toBeNull();
		m.reports.set("E", "sess-B");
		expect(holder(m, "")).toBeNull();
	});

	it("skips a moved-on tab and returns the tab that still holds the session", () => {
		const m = maps();
		m.persisted.set("E", "sess-B");
		m.reports.set("E", "sess-C");
		m.persisted.set("G", "sess-B");
		m.reports.set("G", "sess-B");
		expect(holder(m, "sess-B", ["E", "G"])).toBe("G");
	});
});

describe("tabBoundSessionId (I432)", () => {
	it("is the report once the tab has reported", () => {
		const m = maps();
		m.persisted.set("E", "sess-B");
		m.reports.set("E", "sess-C");
		expect(tabBoundSessionId("E", m.reports, m.persisted)).toBe("sess-C");
	});

	it("is null after a reset report, even with a restored session (save and rename after New chat)", () => {
		const m = maps();
		m.persisted.set("E", "sess-B");
		m.reports.set("E", null);
		expect(tabBoundSessionId("E", m.reports, m.persisted)).toBeNull();
	});

	it("is the restored session before the first report", () => {
		const m = maps();
		m.persisted.set("E", "sess-B");
		expect(tabBoundSessionId("E", m.reports, m.persisted)).toBe("sess-B");
	});

	it("is null with no report and nothing restored", () => {
		const m = maps();
		expect(tabBoundSessionId("E", m.reports, m.persisted)).toBeNull();
	});
});
