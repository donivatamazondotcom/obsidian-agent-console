/**
 * T10 / T13 — createGroupReopener: skip held chats, focus the holder,
 * single-flight, flag cleared on every exit, push back when the panel closed.
 * See [[Confirm Bulk Tab Close and Group Reopen]] §2.
 */
import { describe, it, expect, vi } from "vitest";
import { createGroupReopener, type GroupReopenDeps } from "../group-reopen";
import type { ClosedTabGroup, ClosedTabRecord } from "../recently-closed-stack";

const rec = (sessionId: string, position: number): ClosedTabRecord => ({
	sessionId,
	label: sessionId,
	labelIsCustom: false,
	agentId: "test-agent",
	position,
});

function deps(stack: ClosedTabGroup[], over: Partial<GroupReopenDeps<string>> = {}) {
	const d: GroupReopenDeps<string> = {
		pop: () => stack.pop() ?? null,
		pushBack: vi.fn((g: ClosedTabGroup) => {
			stack.push(g);
		}),
		isHeld: () => false,
		reveal: vi.fn(),
		load: async (r) => `data-${r.sessionId}`,
		isAlive: () => true,
		insert: vi.fn(),
		notifyEmpty: vi.fn(),
		...over,
	};
	return d;
}

describe("createGroupReopener", () => {
	it("inserts a group in ascending position with its loaded data", async () => {
		const d = deps([[rec("c", 3), rec("a", 1)]]);
		await createGroupReopener(() => d)();
		expect(d.insert).toHaveBeenCalledWith([rec("a", 1), rec("c", 3)], ["data-a", "data-c"]);
	});

	it("skips chats already open elsewhere (T10)", async () => {
		const d = deps([[rec("a", 1), rec("b", 2), rec("c", 3)]], {
			isHeld: (id) => id !== "b",
		});
		await createGroupReopener(() => d)();
		expect(d.insert).toHaveBeenCalledWith([rec("b", 2)], ["data-b"]);
	});

	it("an all-held group focuses the first holder and inserts nothing (T10)", async () => {
		const d = deps([[rec("a", 1), rec("b", 2)]], { isHeld: () => true });
		await createGroupReopener(() => d)();
		expect(d.reveal).toHaveBeenCalledWith("a");
		expect(d.insert).not.toHaveBeenCalled();
	});

	it("an empty stack shows the notice", async () => {
		const d = deps([]);
		await createGroupReopener(() => d)();
		expect(d.notifyEmpty).toHaveBeenCalledOnce();
	});

	it("ignores a second press while a group loads (T13)", async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const d = deps([[rec("x", 0)], [rec("a", 1), rec("b", 2)]], {
			load: async (r) => {
				await gate;
				return r.sessionId;
			},
		});
		const reopen = createGroupReopener(() => d);
		const first = reopen();
		await reopen(); // ignored
		release();
		await first;
		expect(d.insert).toHaveBeenCalledTimes(1);
		expect(d.insert).toHaveBeenCalledWith([rec("a", 1), rec("b", 2)], ["a", "b"]);
	});

	it("clears the flag after an empty stack, an all-held group and an error (T13)", async () => {
		const stack: ClosedTabGroup[] = [];
		let held = false;
		let fail = false;
		const d = deps(stack, {
			isHeld: () => held,
			load: async (r) => {
				if (fail) throw new Error("boom");
				return r.sessionId;
			},
		});
		const reopen = createGroupReopener(() => d);
		await reopen(); // empty
		stack.push([rec("h", 0)]);
		held = true;
		await reopen(); // all held
		held = false;
		fail = true;
		stack.push([rec("e", 0)]);
		await expect(reopen()).rejects.toThrow("boom");
		fail = false;
		stack.push([rec("ok", 0)]);
		await reopen(); // the next press works
		expect(d.insert).toHaveBeenCalledWith([rec("ok", 0)], ["ok"]);
	});

	it("inserts nothing (and offers the group back) when the panel closed during the load", async () => {
		const g = [rec("a", 1)];
		const stack: ClosedTabGroup[] = [g];
		const d = deps(stack, { isAlive: () => false });
		await createGroupReopener(() => d)();
		expect(d.insert).not.toHaveBeenCalled();
		expect(d.pushBack).toHaveBeenCalledWith(g);
	});
});
