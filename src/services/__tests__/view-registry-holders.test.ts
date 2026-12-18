/**
 * I433 T6: the registry's holders-changed signal. The real ChatViewRegistry;
 * the view containers are minimal fakes (the view side is ChatView).
 *
 * Spec: [[I433 change spec – sender name is the link]] T6.
 */
import { describe, expect, it, vi } from "vitest";
import { ChatViewRegistry, type IChatViewContainer } from "../view-registry";

function view(id: string): IChatViewContainer {
	return {
		viewId: id,
		viewType: "sidebar",
		onActivate: () => {},
		onDeactivate: () => {},
	} as unknown as IChatViewContainer;
}

describe("I433 T6 holders-changed signal", () => {
	it("fires on register, unregister and notifyHoldersChanged, and stops after unsubscribe", () => {
		const registry = new ChatViewRegistry();
		const listener = vi.fn();
		const unsubscribe = registry.subscribeHolders(listener);
		registry.register(view("v1"));
		expect(listener).toHaveBeenCalledTimes(1);
		registry.notifyHoldersChanged();
		expect(listener).toHaveBeenCalledTimes(2);
		registry.unregister("v1");
		expect(listener).toHaveBeenCalledTimes(3);
		unsubscribe();
		registry.notifyHoldersChanged();
		expect(listener).toHaveBeenCalledTimes(3);
	});

	it("subscribeHolders is usable detached from the registry (stable, no this binding)", () => {
		const registry = new ChatViewRegistry();
		const { subscribeHolders } = registry;
		const listener = vi.fn();
		subscribeHolders(listener);
		registry.notifyHoldersChanged();
		expect(listener).toHaveBeenCalledTimes(1);
		expect(registry.subscribeHolders).toBe(subscribeHolders);
	});
});
