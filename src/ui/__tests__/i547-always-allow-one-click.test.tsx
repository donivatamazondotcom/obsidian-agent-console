/**
 * I547: on Kiro V3, Always allow on an ask with no workspace root and no
 * shell pattern (a file read outside the vault) opened a scope step with
 * nothing to choose, so it took two clicks. Built from a real V3 request
 * through PermissionManager, so the offer comes from kiroScopeOffer.
 *
 * Red on main: the first click opens `.agent-client-permission-scope` and
 * onApprovePermission isn't called.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";
import type * as acp from "@agentclientprotocol/sdk";

vi.mock("obsidian", () => ({ setTooltip: vi.fn() }));

import { PermissionBanner } from "../PermissionBanner";
import { PermissionManager } from "../../acp/permission-handler";
import type { SessionUpdate } from "../../types/session";

afterEach(cleanup);

const OPTIONS: acp.PermissionOption[] = [
	{ optionId: "accept", name: "Allow", kind: "allow_once" },
	{ optionId: "always-accept", name: "Always allow", kind: "allow_always" },
	{ optionId: "reject", name: "Deny", kind: "reject_once" },
	{ optionId: "always-reject", name: "Always deny", kind: "reject_always" },
];

function readOutsideVault(): acp.RequestPermissionRequest {
	return {
		sessionId: "s1",
		toolCall: { toolCallId: "call-1", title: "Read File", status: "pending" },
		options: OPTIONS,
		_meta: { kiro: { consent: { capability: "fs_read", resource: "/private/tmp/x", askType: "implicit" } } },
	} as acp.RequestPermissionRequest;
}

function setup() {
	const updates: SessionUpdate[] = [];
	const manager = new PermissionManager({ onSessionUpdate: (u) => updates.push(u) }, () => false);
	const pending = manager.request(readOutsideVault());
	const shown = updates.find((u) => u.type === "tool_call") as Extract<SessionUpdate, { type: "tool_call" }>;
	const permissionRequest = shown.permissionRequest!;
	const approve = vi.fn((requestId: string, optionId: string, choice?: unknown) => {
		manager.respond(requestId, optionId, choice as never);
		return Promise.resolve();
	});
	return { permissionRequest, approve, pending };
}

describe("I547: Always allow answers on one click when there is nothing to choose", () => {
	it.each([
		["Always allow", "always-accept"],
		["Always deny", "always-reject"],
	])("%s sends at once, with this chat and the exact path, and no scope step", async (label, optionId) => {
		const { permissionRequest, approve, pending } = setup();
		const { container, getByText } = render(
			<PermissionBanner permissionRequest={permissionRequest} onApprovePermission={approve} />,
		);
		let scopeStepSeen = false;
		const observer = new MutationObserver(() => {
			if (container.querySelector(".agent-client-permission-scope")) scopeStepSeen = true;
		});
		observer.observe(container, { childList: true, subtree: true });

		fireEvent.click(getByText(label));
		await Promise.resolve();
		observer.disconnect();

		expect(scopeStepSeen || container.querySelector(".agent-client-permission-scope") !== null).toBe(false);
		expect(approve).toHaveBeenCalledTimes(1);
		expect(approve).toHaveBeenCalledWith(permissionRequest.requestId, optionId);
		await expect(pending).resolves.toEqual({
			outcome: { outcome: "selected", optionId },
			_meta: { kiro: { consent: { scope: "session", resource: "/private/tmp/x" } } },
		});
	});
});
