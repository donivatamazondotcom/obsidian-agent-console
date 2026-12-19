/**
 * I459 B4: the per-agent-session systemPrompt store. Pure functions plus the
 * SessionStore write path through its port (R4: only the port is faked).
 *
 * Spec: I459 spec delta § B4, tests T08 (byte-for-byte), T08a, T08b, T08e,
 * Prune and Size.
 */
import { describe, expect, it } from "vitest";
import {
	bindSystemPrompt,
	EMPTY_SYSTEM_PROMPT_STORE,
	lookupSystemPrompt,
	normalizeSystemPromptStore,
	pruneSystemPromptStore,
	systemPromptHash,
	type SystemPromptStore,
} from "../system-prompt-store";
import { SessionStore, type SessionStorePort } from "../session-store";
import type { SavedSessionInfo } from "../../types/session";

const TEXT = "You are running inside Obsidian.\n\nWorking directory: /v";
const V = { text: TEXT, cwd: "/v", vaultRoot: "/v" };

function fakePort(): SessionStorePort & { store: SystemPromptStore; sessions: SavedSessionInfo[] } {
	const port = {
		store: EMPTY_SYSTEM_PROMPT_STORE,
		sessions: [] as SavedSessionInfo[],
		getSavedSessions: () => port.sessions,
		saveSession: async (info: SavedSessionInfo) => {
			port.sessions = [...port.sessions.filter((s) => s.recordId !== info.recordId), info];
		},
		getSystemPromptStore: () => port.store,
		saveSystemPromptStore: async (s: SystemPromptStore) => {
			port.store = JSON.parse(JSON.stringify(s)) as SystemPromptStore;
		},
	};
	return port;
}

describe("I459 B4: system prompt store", () => {
	it("T08: lookup returns the bound text byte for byte, with its paths", () => {
		const s = bindSystemPrompt(EMPTY_SYSTEM_PROMPT_STORE, "sess_1", V, "claude", 1);
		expect(lookupSystemPrompt(s, "sess_1")).toEqual(V);
		expect(lookupSystemPrompt(s, "sess_2")).toBeUndefined();
	});

	it("deduplicates by content; the hash covers the paths", () => {
		let s = bindSystemPrompt(EMPTY_SYSTEM_PROMPT_STORE, "a", V, "claude", 1);
		s = bindSystemPrompt(s, "b", V, "claude", 2);
		expect(Object.keys(s.systemPromptTexts)).toHaveLength(1);
		// T08e: same text, different cwd → its own record, each resent unchanged.
		s = bindSystemPrompt(s, "c", { ...V, cwd: "/other" }, "claude", 3);
		expect(Object.keys(s.systemPromptTexts)).toHaveLength(2);
		expect(lookupSystemPrompt(s, "a")?.cwd).toBe("/v");
		expect(lookupSystemPrompt(s, "c")?.cwd).toBe("/other");
		expect(systemPromptHash(V)).toMatch(/^[0-9a-f]{64}$/);
	});

	it("T08b: a fallback rebind writes a new entry; the old session keeps its own", () => {
		let s = bindSystemPrompt(EMPTY_SYSTEM_PROMPT_STORE, "old", V, "claude", 1);
		const fresh = { ...V, text: TEXT + "\n\nReply in German." };
		s = bindSystemPrompt(s, "new", fresh, "claude", 2);
		expect(lookupSystemPrompt(s, "new")?.text).toBe(fresh.text);
		expect(lookupSystemPrompt(s, "old")?.text).toBe(TEXT);
	});

	it("Prune: drops entries no record or tab holds and unused texts; no count cap (review M2)", () => {
		let s = EMPTY_SYSTEM_PROMPT_STORE;
		for (let i = 0; i < 600; i++) {
			s = bindSystemPrompt(s, `s${i}`, { ...V, text: `t${i % 3}` }, "claude", i);
		}
		s = bindSystemPrompt(s, "gone", { ...V, text: "only-gone" }, "claude", 999);
		const kept = new Set(Array.from({ length: 600 }, (_, i) => `s${i}`));
		const p = pruneSystemPromptStore(s, kept);
		expect(Object.keys(p.sessionSystemPrompts)).toHaveLength(600);
		expect(p.sessionSystemPrompts.gone).toBeUndefined();
		expect(Object.values(p.systemPromptTexts).map((t) => t.text)).not.toContain("only-gone");
		// Nothing to drop → same object (no write).
		expect(pruneSystemPromptStore(p, kept)).toBe(p);
	});

	it("Size: 500 entries with one text add at most 120 KB as written", () => {
		let s = EMPTY_SYSTEM_PROMPT_STORE;
		const big = { ...V, text: "x".repeat(4000) };
		for (let i = 0; i < 500; i++) {
			s = bindSystemPrompt(s, `0123456789abcdef-session-${i}`, big, "claude-code-acp", 1765000000000 + i);
		}
		const bytes = Buffer.byteLength(JSON.stringify(s, null, 2));
		expect(bytes).toBeLessThanOrEqual(120 * 1024);
	});

	it("normalize drops malformed entries and entries whose text is missing", () => {
		const good = bindSystemPrompt(EMPTY_SYSTEM_PROMPT_STORE, "a", V, "claude", 1);
		const warns: string[] = [];
		const n = normalizeSystemPromptStore(
			{ ...good.systemPromptTexts, bad: { text: 1 } },
			{
				...good.sessionSystemPrompts,
				orphan: { hash: "nope", agentId: "claude", savedAt: 1 },
				junk: "x",
			},
			(m) => warns.push(m),
		);
		expect(lookupSystemPrompt(n, "a")).toEqual(V);
		expect(n.sessionSystemPrompts.orphan).toBeUndefined();
		expect(n.sessionSystemPrompts.junk).toBeUndefined();
		expect(warns).toHaveLength(3);
		expect(normalizeSystemPromptStore(undefined, null)).toEqual(EMPTY_SYSTEM_PROMPT_STORE);
	});
});

describe("I459 B4: SessionStore writes through its port", () => {
	it("bind is serialized in the write queue and T08a a turn-end save keeps the entry", async () => {
		const port = fakePort();
		const store = new SessionStore(port);
		await store.bindSystemPrompt({ sessionId: "sess_1", agentId: "claude", value: V });
		const recordId = await store.recordTurnSave({
			sessionId: "sess_1",
			agentId: "claude",
			cwd: "/v",
			messages: [
				{ id: "m1", role: "user", content: [{ type: "text", text: "Hello" }], timestamp: new Date(), sentAt: 1 },
			] as unknown as Parameters<SessionStore["recordTurnSave"]>[0]["messages"],
			turnEnded: true,
		});
		expect(recordId).not.toBeNull();
		expect(port.sessions).toHaveLength(1);
		expect(store.getSystemPrompt("sess_1")).toEqual(V);
		await store.pruneSystemPrompts(new Set(["sess_1"]));
		expect(store.getSystemPrompt("sess_1")).toEqual(V);
		await store.pruneSystemPrompts(new Set());
		expect(store.getSystemPrompt("sess_1")).toBeUndefined();
	});

	it("a port without the store reads as empty and writes nothing", async () => {
		const store = new SessionStore({ getSavedSessions: () => [], saveSession: async () => {} });
		await store.bindSystemPrompt({ sessionId: "s", agentId: "claude", value: V });
		expect(store.getSystemPrompt("s")).toBeUndefined();
	});
});

describe("I459 B4 review L5: the real SettingsService port, through a data.json round trip", () => {
	it("binds, survives a save and normalize, and prunes", async () => {
		const { SettingsService } = await import("../settings-service");
		const { DEFAULT_SETTINGS, normalizeRawSettings } = await import("../settings-normalizer");
		const settings = { ...DEFAULT_SETTINGS };
		let saved: unknown = null;
		const plugin = {
			settings,
			saveSettings: async () => {
				saved = JSON.parse(JSON.stringify(plugin.settings));
			},
			getLiveSessionIds: () => [],
		};
		const service = new SettingsService(
			settings,
			plugin as unknown as ConstructorParameters<typeof SettingsService>[1],
		);
		await service.sessionStore.bindSystemPrompt({ sessionId: "sess_1", agentId: "claude", value: V });
		expect(service.sessionStore.getSystemPrompt("sess_1")).toEqual(V);
		const reread = normalizeRawSettings(saved as Record<string, unknown>, DEFAULT_SETTINGS, (k) => k);
		const again = new SettingsService(
			reread,
			{ ...plugin, settings: reread } as unknown as ConstructorParameters<typeof SettingsService>[1],
		);
		expect(again.sessionStore.getSystemPrompt("sess_1")).toEqual(V);
		await again.sessionStore.pruneSystemPrompts(new Set());
		expect(again.sessionStore.getSystemPrompt("sess_1")).toBeUndefined();
	});
});

describe("I459 B4 review M2: the record marks a session that got systemPrompt", () => {
	it("is set at bind, kept on later saves of that session, dropped when the record moves", async () => {
		const { resolveSessionMetadataWrite } = await import("../session-metadata");
		const messages = [
			{ id: "m1", role: "user", content: [{ type: "text", text: "Hi" }], timestamp: new Date() },
		] as unknown as Parameters<typeof resolveSessionMetadataWrite>[1]["messages"];
		const common = { recordId: "r1", agentId: "claude", cwd: "/v", messages, now: "2026-12-17T00:00:00Z" };
		const created = resolveSessionMetadataWrite(undefined, { ...common, sessionId: "s1", systemPromptAtBind: true });
		expect(created?.systemPromptSessionId).toBe("s1");
		const later = resolveSessionMetadataWrite(created ?? undefined, { ...common, sessionId: "s1" });
		expect(later?.systemPromptSessionId).toBe("s1");
		const moved = resolveSessionMetadataWrite(later ?? undefined, { ...common, sessionId: "s2" });
		expect(moved?.systemPromptSessionId).toBeUndefined();
	});
});

describe("I459 review r2 M1: the real turn save writes the record marker", () => {
	it("recordTurnSave with systemPromptAtBind sets systemPromptSessionId", async () => {
		const port = fakePort();
		const store = new SessionStore(port);
		await store.recordTurnSave({
			sessionId: "sess_1",
			agentId: "claude",
			cwd: "/v",
			messages: [
				{ id: "m1", role: "user", content: [{ type: "text", text: "Hi" }], timestamp: new Date(), sentAt: 1 },
			] as unknown as Parameters<SessionStore["recordTurnSave"]>[0]["messages"],
			turnEnded: true,
			systemPromptAtBind: true,
		});
		expect(port.sessions[0].systemPromptSessionId).toBe("sess_1");
	});
});

describe("I459 review r2 L9: the record marker is validated when saved chats load", () => {
	it("drops a non-string systemPromptSessionId", async () => {
		const { normalizeSavedSessions } = await import("../session-record");
		const warns: string[] = [];
		const [r] = normalizeSavedSessions(
			[{ recordId: "r", sessionId: "s", agentId: "claude", cwd: "/v", title: "t", createdAt: "x", updatedAt: "x", systemPromptSessionId: 5 }],
			(m) => warns.push(m),
		);
		expect(r.systemPromptSessionId).toBeUndefined();
		expect(warns.some((w) => w.includes("systemPromptSessionId"))).toBe(true);
	});
});
