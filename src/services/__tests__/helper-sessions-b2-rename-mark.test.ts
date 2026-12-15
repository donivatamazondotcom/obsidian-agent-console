/**
 * Agent-Spawned Sessions slice (b), PR b2, step 4c (§2 Label, T25): a user
 * rename marks the saved record (`titleIsCustom`), and an engine title
 * passed with `keepCustom` never replaces a marked title. Enters at the
 * single writer (`SessionStore`) against an async port that yields between
 * its read and write, as SessionStorage does (R2); asserts the persisted
 * record (R3).
 */
import { describe, expect, it } from "vitest";
import { SessionStore, type SessionStorePort } from "../session-store";
import type { SavedSessionInfo } from "../../types/session";

class FakePort implements SessionStorePort {
	constructor(public sessions: SavedSessionInfo[] = []) {}
	getSavedSessions(): SavedSessionInfo[] {
		return this.sessions;
	}
	saveSession = async (info: SavedSessionInfo): Promise<void> => {
		const snapshot = [...this.sessions];
		await Promise.resolve();
		const idx = snapshot.findIndex((s) => s.recordId === info.recordId);
		if (idx >= 0) snapshot[idx] = info;
		else snapshot.push(info);
		this.sessions = snapshot;
	};
}

const rec = (over: Partial<SavedSessionInfo> = {}): SavedSessionInfo => ({
	recordId: "r1",
	sessionId: "H",
	agentId: "kiro-cli",
	cwd: "/vault",
	title: "Session",
	createdAt: "2026-12-14T00:00:00.000Z",
	updatedAt: "2026-12-14T00:00:00.000Z",
	...over,
});

const target = { recordId: "r1", sessionId: "H", agentId: "kiro-cli", cwd: "/vault" };

describe("T25: a rename marks the record and an engine title keeps it", () => {
	it("renameSession sets titleIsCustom", async () => {
		const port = new FakePort([rec()]);
		const store = new SessionStore(port);
		await store.renameSession({ ...target, title: "My lint run", createIfMissing: false });
		expect(port.sessions[0]).toMatchObject({ title: "My lint run", titleIsCustom: true });
	});

	it("a rename to the title already saved still writes the mark", async () => {
		const port = new FakePort([rec({ title: "Lint the vault" })]);
		const store = new SessionStore(port);
		await store.renameSession({ ...target, title: "Lint the vault", createIfMissing: false });
		expect(port.sessions[0]).toMatchObject({ title: "Lint the vault", titleIsCustom: true });
	});

	it("a rename that creates the record marks it", async () => {
		const port = new FakePort([]);
		const store = new SessionStore(port);
		await store.renameSession({ ...target, title: "Mine", createIfMissing: true });
		expect(port.sessions[0]).toMatchObject({ title: "Mine", titleIsCustom: true });
	});

	it("an engine title (keepCustom) replaces an unmarked title", async () => {
		const port = new FakePort([rec()]);
		const store = new SessionStore(port);
		await store.applySuggestedTitle({ ...target, suggestedTitle: "Lint the vault", keepCustom: true });
		expect(port.sessions[0]?.title).toBe("Lint the vault");
		expect(port.sessions[0]?.titleIsCustom).toBeUndefined();
	});

	it("an engine title (keepCustom) never replaces a marked title, also when queued behind the rename", async () => {
		const port = new FakePort([rec()]);
		const store = new SessionStore(port);
		const rename = store.renameSession({ ...target, title: "Mine", createIfMissing: false });
		const engine = store.applySuggestedTitle({ ...target, suggestedTitle: "Lint the vault", keepCustom: true });
		await Promise.all([rename, engine]);
		expect(port.sessions[0]).toMatchObject({ title: "Mine", titleIsCustom: true });
	});

	it("an AI title without keepCustom is unchanged: it still replaces the title", async () => {
		const port = new FakePort([rec({ title: "Mine", titleIsCustom: true })]);
		const store = new SessionStore(port);
		await store.applySuggestedTitle({ ...target, suggestedTitle: "AI title" });
		expect(port.sessions[0]?.title).toBe("AI title");
	});
});
