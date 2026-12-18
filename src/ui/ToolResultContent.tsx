/**
 * Renders a tool result made of standard ACP content blocks (I459 C3,
 * upstream RAIT-09 #386): text, image, audio, resource links and embedded
 * resources. Mounted only inside an expanded tool-call body.
 *
 * Safety (Obsidian plugin guidelines § Security, developer policies §
 * Disclosures):
 * - text is a plain text node in a `<pre>`, never parsed as HTML or markdown
 * - images render only from inline base64 data, and only for PNG, JPEG,
 *   GIF and WebP; SVG (which can carry script) and every other type show a
 *   one-line note instead
 * - nothing is fetched: a resource link is something the user may click,
 *   opened by `openResourceLink`, never loaded by the plugin
 *
 * Every block renders the number of lines `countResultBlockLines` counts,
 * so the collapsed badge equals what expanding shows (I03). One-line
 * items carry `agent-client-tool-result-line`; multi-line text is a `<pre>`.
 */

import * as React from "react";
const { memo, useMemo } = React;
import type { App } from "obsidian";
import type { ToolResultBlock } from "../types/chat";
import { t } from "../i18n";
import {
	openResourceLink,
	resolveResourceLink,
	vaultRootOf,
} from "../utils/resource-link";
import { resultDisplayText } from "../utils/toolCallSummary";

/** Image types rendered inline. SVG is left out on purpose. */
const ALLOWED_IMAGE_MIME = new Set([
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
]);

/** Any audio type renders in the player. */
const AUDIO_MIME = /^audio\//;

/**
 * `data:` URIs, built once per block object. A streaming row re-renders on
 * every flush; without this each render would concatenate up to 2 MB again
 * and hand the browser a new string to compare.
 */
const dataUriCache = new WeakMap<ToolResultBlock, string>();

function dataUri(
	block: Extract<ToolResultBlock, { type: "image" | "audio" }>,
): string | null {
	if (block.data === undefined) return null;
	let uri = dataUriCache.get(block);
	if (uri === undefined) {
		uri = `data:${block.mimeType};base64,${block.data}`;
		dataUriCache.set(block, uri);
	}
	return uri;
}

const MB = 1024 * 1024;

/** One decimal, in the user's number format. */
const ONE_DECIMAL = new Intl.NumberFormat(undefined, {
	minimumFractionDigits: 1,
	maximumFractionDigits: 1,
});

function formatMb(bytes: number | undefined): string {
	return ONE_DECIMAL.format((bytes ?? 0) / MB);
}

/** A file size for a one-line label: bytes, KB or MB. */
export function formatFileSize(bytes: number): string {
	if (bytes < 1024) return t("chat.toolCall.sizeBytes", { count: bytes });
	if (bytes < MB) {
		return t("chat.toolCall.sizeKb", {
			count: new Intl.NumberFormat().format(Math.round(bytes / 1024)),
		});
	}
	return t("chat.toolCall.sizeMb", { count: formatMb(bytes) });
}

interface ToolResultContentProps {
	blocks: ToolResultBlock[];
	/** The row's `rawOutput`: decides whether a wrapping fence is the agent's (r4 M1). */
	rawOutput?: unknown;
	app: App;
	/** Vault root on disk ("" when the adapter has none). */
	vaultPath: string;
}

export const ToolResultContent = memo(function ToolResultContent({
	blocks,
	rawOutput,
	app,
	vaultPath,
}: ToolResultContentProps) {
	if (blocks.length === 0) return null;
	return (
		<div className="agent-client-tool-result">
			{blocks.map((block, index) => (
				<ResultBlock
					key={index}
					block={block}
					rawOutput={rawOutput}
					app={app}
					vaultPath={vaultPath}
				/>
			))}
		</div>
	);
});

interface ResultBlockProps {
	block: ToolResultBlock;
	rawOutput?: unknown;
	app: App;
	vaultPath: string;
}

const ResultBlock = memo(function ResultBlock({
	block,
	rawOutput,
	app,
	vaultPath,
}: ResultBlockProps) {
	switch (block.type) {
		case "text": {
			// The agent's own wrapping fence shows as its inside (r4 M1).
			const shown = resultDisplayText(block.text, rawOutput);
			if (shown.length === 0) return null;
			return (
				<pre className="agent-client-tool-result-text" translate="no">
					{shown}
				</pre>
			);
		}
		case "image":
			return <ImageBlock block={block} />;
		case "audio":
			return <AudioBlock block={block} />;
		case "resource_link":
			return <LinkBlock block={block} app={app} vaultPath={vaultPath} />;
		case "resource": {
			const res = block.resource;
			if (res.kind === "text") {
				return (
					<div className="agent-client-tool-result-resource">
						<div
							className="agent-client-tool-result-line agent-client-tool-result-label"
							translate="no"
						>
							{res.uri}
						</div>
						{res.text.length > 0 && (
							<pre className="agent-client-tool-result-text" translate="no">
								{res.text}
							</pre>
						)}
					</div>
				);
			}
			return (
				<div className="agent-client-tool-result-line agent-client-tool-result-note">
					<span className="agent-client-tool-result-label" translate="no">
						{res.uri}
					</span>{" "}
					{t("chat.toolCall.fileInfo", {
						mime: res.mimeType ?? t("chat.toolCall.unknownFileType"),
						size: formatFileSize(res.size),
					})}
				</div>
			);
		}
		default:
			return null;
	}
});

function ImageBlock({
	block,
}: {
	block: Extract<ToolResultBlock, { type: "image" }>;
}) {
	const src = useMemo(
		() => (ALLOWED_IMAGE_MIME.has(block.mimeType) ? dataUri(block) : null),
		[block],
	);
	if (block.data === undefined) {
		return (
			<div className="agent-client-tool-result-line agent-client-tool-result-note">
				{t("chat.toolCall.imageNotSaved", { size: formatMb(block.omittedBytes) })}
			</div>
		);
	}
	if (src === null) {
		return (
			<div className="agent-client-tool-result-line agent-client-tool-result-note">
				{t("chat.toolCall.imageNotShown", { mime: block.mimeType })}
			</div>
		);
	}
	return (
		<div className="agent-client-tool-result-line agent-client-tool-result-media">
			<img
				className="agent-client-tool-result-image"
				src={src}
				alt={t("chat.toolCall.resultImageAlt")}
			/>
		</div>
	);
}

function AudioBlock({
	block,
}: {
	block: Extract<ToolResultBlock, { type: "audio" }>;
}) {
	const src = useMemo(
		() => (AUDIO_MIME.test(block.mimeType) ? dataUri(block) : null),
		[block],
	);
	if (block.data === undefined) {
		return (
			<div className="agent-client-tool-result-line agent-client-tool-result-note">
				{t("chat.toolCall.audioNotSaved", { size: formatMb(block.omittedBytes) })}
			</div>
		);
	}
	if (src === null) {
		return (
			<div className="agent-client-tool-result-line agent-client-tool-result-note">
				{t("chat.toolCall.audioNotShown", { mime: block.mimeType })}
			</div>
		);
	}
	return (
		<div className="agent-client-tool-result-line agent-client-tool-result-media">
			<audio
				className="agent-client-tool-result-audio"
				controls
				src={src}
				aria-label={t("chat.toolCall.resultAudioLabel")}
			/>
		</div>
	);
}

function LinkBlock({
	block,
	app,
	vaultPath,
}: {
	block: Extract<ToolResultBlock, { type: "resource_link" }>;
	app: App;
	vaultPath: string;
}) {
	const label = block.title || block.name;
	// One vault root for rendering and for the click (review r2 L5).
	const root = vaultRootOf(app) ?? (vaultPath || null);
	const target = useMemo(
		() => resolveResourceLink(block.uri, root),
		[block.uri, root],
	);
	if (target.kind === "none") {
		return (
			<div className="agent-client-tool-result-line agent-client-tool-result-label">
				{label}
			</div>
		);
	}
	return (
		<div className="agent-client-tool-result-line">
			<a
				className="agent-client-tool-result-link"
				// A vault note opens through openResourceLink only, so a
				// middle-click can't hand a file:// URI to the OS (review r2 L5).
				href={target.kind === "external" ? target.url : "#"}
				onClick={(e) => {
					e.preventDefault();
					openResourceLink(app, block.uri, root);
				}}
				onAuxClick={(e) => {
					if (e.button !== 1) return;
					e.preventDefault();
					openResourceLink(app, block.uri, root);
				}}
			>
				{label}
			</a>
		</div>
	);
}
