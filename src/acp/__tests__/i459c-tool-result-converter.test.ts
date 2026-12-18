/**
 * I459 part C1 (upstream RAIT-09 #386): standard ACP `content` items in
 * tool results.
 *
 * Before: `AcpTypeConverter.toToolCallContent` kept only diffs and
 * terminals and dropped every `content` item, so a tool result that came
 * as text, an image, audio, a link or an embedded resource rendered empty.
 *
 * Contract: each `content` item converts to a domain `content` item; a
 * block type this build doesn't know is dropped; an array that converts to
 * nothing still returns `undefined`, so a `tool_call_update` whose items
 * were all skipped never clears a row (T17d). Enters at the converter, the
 * acp/ boundary the handler and the permission handler both call.
 */
import { describe, expect, it } from "vitest";
import type * as acp from "@agentclientprotocol/sdk";

import { AcpTypeConverter } from "../type-converter";

function contentItem(block: unknown): acp.ToolCallContent {
	return { type: "content", content: block } as acp.ToolCallContent;
}

describe("I459 C1: toToolCallContent converts standard content blocks", () => {
	it("converts a text block", () => {
		expect(
			AcpTypeConverter.toToolCallContent([
				contentItem({ type: "text", text: "hello\nworld" }),
			]),
		).toEqual([
			{ type: "content", content: { type: "text", text: "hello\nworld" } },
		]);
	});

	it("converts image and audio blocks with their data and MIME type", () => {
		expect(
			AcpTypeConverter.toToolCallContent([
				contentItem({ type: "image", data: "iVBORw0K", mimeType: "image/png", uri: "x" }),
				contentItem({ type: "audio", data: "UklGRg==", mimeType: "audio/wav" }),
			]),
		).toEqual([
			{ type: "content", content: { type: "image", data: "iVBORw0K", mimeType: "image/png" } },
			{ type: "content", content: { type: "audio", data: "UklGRg==", mimeType: "audio/wav" } },
		]);
	});

	it("converts a resource_link with its optional fields", () => {
		expect(
			AcpTypeConverter.toToolCallContent([
				contentItem({
					type: "resource_link",
					uri: "https://example.com/a",
					name: "a",
					title: "Page A",
					mimeType: "text/html",
					size: 12,
				}),
				contentItem({ type: "resource_link", uri: "file:///v/b.md", name: "b.md", title: null }),
			]),
		).toEqual([
			{
				type: "content",
				content: {
					type: "resource_link",
					uri: "https://example.com/a",
					name: "a",
					title: "Page A",
					mimeType: "text/html",
					size: 12,
				},
			},
			{ type: "content", content: { type: "resource_link", uri: "file:///v/b.md", name: "b.md" } },
		]);
	});

	it("converts an embedded text resource and keeps only the length of a blob", () => {
		expect(
			AcpTypeConverter.toToolCallContent([
				contentItem({
					type: "resource",
					resource: { uri: "file:///v/a.ts", text: "const a = 1;", mimeType: "text/x-typescript" },
				}),
				contentItem({
					type: "resource",
					resource: { uri: "file:///v/b.bin", blob: "AAAA", mimeType: "application/octet-stream" },
				}),
			]),
		).toEqual([
			{
				type: "content",
				content: {
					type: "resource",
					resource: { kind: "text", uri: "file:///v/a.ts", text: "const a = 1;", mimeType: "text/x-typescript" },
				},
			},
			{
				type: "content",
				content: {
					type: "resource",
					resource: { kind: "blob", uri: "file:///v/b.bin", mimeType: "application/octet-stream", size: 3 },
				},
			},
		]);
	});

	it("keeps diffs and terminals and their order next to content items", () => {
		expect(
			AcpTypeConverter.toToolCallContent([
				{ type: "diff", path: "/v/a.md", newText: "b", oldText: "a" },
				contentItem({ type: "text", text: "done" }),
				{ type: "terminal", terminalId: "t1" },
			]),
		).toEqual([
			{ type: "diff", path: "/v/a.md", newText: "b", oldText: "a" },
			{ type: "content", content: { type: "text", text: "done" } },
			{ type: "terminal", terminalId: "t1" },
		]);
	});

	it("drops unknown block types and keeps the known ones", () => {
		expect(
			AcpTypeConverter.toToolCallContent([
				contentItem({ type: "hologram", data: "x" }),
				contentItem({ type: "text", text: "kept" }),
			]),
		).toEqual([{ type: "content", content: { type: "text", text: "kept" } }]);
	});

	it("T17d: an array that converts to nothing returns undefined", () => {
		expect(AcpTypeConverter.toToolCallContent([])).toBeUndefined();
		expect(
			AcpTypeConverter.toToolCallContent([contentItem({ type: "hologram" })]),
		).toBeUndefined();
	});
});
