import * as acp from "@agentclientprotocol/sdk";
import type * as acpUnstable from "@agentclientprotocol/sdk/unstable";
import { isKiroCliCommand } from "./kiro-v3";
import type {
	ToolCallContent,
	ToolResultBlock,
	PromptContent,
} from "../types/chat";
import type {
	InitializeResult,
	SessionConfigOption,
	SessionConfigSelectGroup,
	SessionConfigSelectOption,
	SessionResult,
	SlashCommand,
	RawAgentCapabilities,
	AgentCapabilities,
} from "../types/session";

/**
 * Decoded byte size of a base64 string, without decoding it. An embedded
 * blob keeps only this (I459 C1), so its bytes never reach the transcript.
 */
function base64DecodedSize(b64: string): number {
	const len = b64.replace(/\s/g, "").length;
	if (len === 0) return 0;
	const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
	return Math.floor((len * 3) / 4) - padding;
}

/**
 * Common shape of ACP session responses.
 *
 * NewSessionResponse and ForkSessionResponse include sessionId.
 * LoadSessionResponse and ResumeSessionResponse do not (the sessionId
 * is the same as the request parameter). This interface captures the
 * shared fields for type-safe conversion; sessionId is optional here
 * and supplied explicitly when missing from the response.
 */
/**
 * Raw legacy model-state shape. Removed from the ACP SDK types in 0.24
 * (superseded by configOptions), but agents such as kiro-cli still emit it
 * on the wire in session responses, and the SDK passes the untyped field
 * through unchanged. Typed here as the raw shape so the converter can
 * re-surface it. See the "Restore Kiro Model Selection" spec.
 */
interface LegacyModelState {
	currentModelId: string;
	availableModels: Array<{
		modelId: string;
		name: string;
		description?: string | null;
	}>;
}

interface AcpSessionResponse {
	sessionId?: string;
	modes?: acp.SessionModeState | null;
	configOptions?: acp.SessionConfigOption[] | null;
	/**
	 * Legacy model state, untyped by the SDK since 0.24 but still emitted by
	 * some agents (e.g. kiro-cli). Surfaced via {@link LegacyModelState}.
	 */
	models?: LegacyModelState | null;
}

/**
 * Type converter between ACP Protocol types and Domain types.
 *
 * This adapter ensures the domain layer remains independent of the ACP library.
 * When the ACP protocol changes, only this converter needs to be updated.
 */
export class AcpTypeConverter {
	/**
	 * Convert ACP ToolCallContent to domain ToolCallContent.
	 *
	 * Filters out content types that are not supported by the domain model:
	 * - Supports: "diff", "terminal"
	 * - Ignores: "content" (not implemented in UI)
	 *
	 * @param acpContent - Tool call content from ACP protocol
	 * @returns Domain model tool call content, or undefined if input is null/empty
	 */
	/**
	 * Convert ACP AvailableCommand[] to domain SlashCommand[].
	 */
	static toSlashCommands(
		acpCommands: acp.AvailableCommand[] | undefined | null,
	): SlashCommand[] {
		return (acpCommands || []).map((cmd) => ({
			name: cmd.name,
			description: cmd.description,
			hint: cmd.input?.hint ?? null,
		}));
	}

	static toToolCallContent(
		acpContent: acp.ToolCallContent[] | undefined | null,
	): ToolCallContent[] | undefined {
		if (!acpContent) return undefined;

		const converted: ToolCallContent[] = [];

		for (const item of acpContent) {
			if (item.type === "diff") {
				converted.push({
					type: "diff",
					path: item.path,
					newText: item.newText,
					oldText: item.oldText,
				});
			} else if (item.type === "terminal") {
				converted.push({
					type: "terminal",
					terminalId: item.terminalId,
				});
			} else if (item.type === "content") {
				// I459 C1 (#386): standard content blocks. A block type this
				// build doesn't know is dropped.
				const block = this.toToolResultBlock(item.content);
				if (block) converted.push({ type: "content", content: block });
			}
			// "session" items have no rendering here and are dropped.
		}

		// An array that converts to nothing (all items unknown, or `[]` after
		// the SDK skipped items it couldn't parse) is "no content", so a
		// tool_call_update never clears a row by accident (T17d).
		return converted.length > 0 ? converted : undefined;
	}

	/** One ACP content block → domain tool-result block, or null if unknown. */
	private static toToolResultBlock(
		block: acp.ContentBlock,
	): ToolResultBlock | null {
		switch (block.type) {
			case "text":
				return { type: "text", text: block.text };
			case "image":
				return { type: "image", data: block.data, mimeType: block.mimeType };
			case "audio":
				return { type: "audio", data: block.data, mimeType: block.mimeType };
			case "resource_link": {
				const link: Extract<ToolResultBlock, { type: "resource_link" }> = {
					type: "resource_link",
					uri: block.uri,
					name: block.name,
				};
				if (block.title) link.title = block.title;
				if (block.mimeType) link.mimeType = block.mimeType;
				if (typeof block.size === "number") link.size = block.size;
				return link;
			}
			case "resource": {
				const res = block.resource;
				if ("text" in res && typeof res.text === "string") {
					return {
						type: "resource",
						resource: {
							kind: "text",
							uri: res.uri,
							text: res.text,
							...(res.mimeType ? { mimeType: res.mimeType } : {}),
						},
					};
				}
				if ("blob" in res && typeof res.blob === "string") {
					return {
						type: "resource",
						resource: {
							kind: "blob",
							uri: res.uri,
							...(res.mimeType ? { mimeType: res.mimeType } : {}),
							size: base64DecodedSize(res.blob),
						},
					};
				}
				return null;
			}
			default:
				return null;
		}
	}

	/**
	 * Convert domain PromptContent to ACP ContentBlock.
	 *
	 * This converts our domain-layer prompt content to the ACP protocol format
	 * for sending to the agent.
	 *
	 * @param content - Domain prompt content (text, image, resource, or resource_link)
	 * @returns ACP ContentBlock for use with the prompt API
	 */
	/**
	 * Convert ACP SessionConfigOption[] to domain SessionConfigOption[].
	 *
	 * @param acpOptions - Config options from ACP protocol
	 * @returns Domain model config options
	 */
	static toSessionConfigOptions(
		acpOptions: acp.SessionConfigOption[],
	): SessionConfigOption[] {
		const result: SessionConfigOption[] = [];
		for (const opt of acpOptions) {
			// Domain models select-type config options only. Boolean config
			// options (added to the ACP schema after the domain type was
			// written) have no UI representation and are skipped, matching
			// pre-1.0 behavior where SessionConfigOption was select-only.
			if (opt.type !== "select") continue;
			result.push({
				id: opt.id,
				name: opt.name,
				description: opt.description ?? undefined,
				category: opt.category ?? undefined,
				type: "select",
				currentValue: opt.currentValue,
				options: this.toSessionConfigSelectOptions(opt.options),
			});
		}
		return result;
	}

	private static toSessionConfigSelectOptions(
		acpOptions: acp.SessionConfigSelectOptions,
	): SessionConfigSelectOption[] | SessionConfigSelectGroup[] {
		if (acpOptions.length === 0) return [];

		// Determine if grouped or flat by checking first element
		const first = acpOptions[0];
		if ("group" in first) {
			return (acpOptions as acp.SessionConfigSelectGroup[]).map((g) => ({
				group: g.group,
				name: g.name,
				options: g.options.map((o) => ({
					value: o.value,
					name: o.name,
					description: o.description ?? undefined,
				})),
			}));
		}

		return (acpOptions as acp.SessionConfigSelectOption[]).map((o) => ({
			value: o.value,
			name: o.name,
			description: o.description ?? undefined,
		}));
	}

	/**
	 * Convert ACP session response to domain SessionResult.
	 *
	 * Handles the modes/models/configOptions conversion that is common
	 * to newSession, loadSession, resumeSession, and forkSession responses.
	 *
	 * ACP uses `null` for absent optional fields, while domain uses `undefined`.
	 * This method normalizes that difference.
	 *
	 * @param sessionId - The session ID (from response or from request params)
	 * @param response - ACP session response (new/load/resume/fork)
	 * @returns Domain SessionResult
	 */
	static toSessionResult(
		sessionId: string,
		response: AcpSessionResponse,
	): SessionResult {
		let modes: SessionResult["modes"];
		if (response.modes) {
			modes = {
				availableModes: response.modes.availableModes.map((m) => ({
					id: m.id,
					name: m.name,
					description: m.description ?? undefined,
				})),
				currentModeId: response.modes.currentModeId,
			};
		}

		// Model state was dropped from the ACP SDK types in 0.24, but agents
		// such as kiro-cli still emit `models` on the wire in session responses
		// and the SDK passes the untyped field through. Re-surface it here —
		// validated at this trust boundary — so the model picker and header
		// model name work for those agents. Agents that don't send it (e.g.
		// Claude Code) leave `models` undefined; never coerce.
		let models: SessionResult["models"];
		const rawModels = response.models;
		if (
			rawModels &&
			Array.isArray(rawModels.availableModels) &&
			typeof rawModels.currentModelId === "string"
		) {
			models = {
				availableModels: rawModels.availableModels.map((m) => ({
					modelId: m.modelId,
					name: m.name,
					description: m.description ?? undefined,
				})),
				currentModelId: rawModels.currentModelId,
			};
		}

		const configOptions = response.configOptions
			? this.toSessionConfigOptions(response.configOptions)
			: undefined;

		return {
			sessionId,
			modes,
			models,
			configOptions,
		};
	}

	static toAcpContentBlock(content: PromptContent): acp.ContentBlock {
		switch (content.type) {
			case "text":
				return { type: "text", text: content.text };
			case "image":
				return {
					type: "image",
					data: content.data,
					mimeType: content.mimeType,
				};
			case "resource":
				return {
					type: "resource",
					resource: {
						uri: content.resource.uri,
						mimeType: content.resource.mimeType,
						text: content.resource.text,
					},
					annotations: content.annotations,
				};
			case "resource_link":
				return {
					type: "resource_link",
					uri: content.uri,
					name: content.name,
					mimeType: content.mimeType,
					size: content.size,
				};
		}
	}

	/**
	 * Normalize the raw ACP `initialize` capability bag into the uniform
	 * {@link AgentCapabilities} domain record.
	 *
	 * This is THE single anti-corruption boundary for agent-capability
	 * variance: every external shape difference (`undefined` sub-caps, present
	 * objects, absent bag) collapses here into total, explicit booleans. The
	 * rest of the app consumes the record and never re-reads the raw bag's
	 * session-capability shape nor branches on agent id.
	 *
	 * @param raw - Raw capabilities from {@link toInitializeResult}, or undefined
	 * @returns Normalized record (all-false when raw is absent)
	 */
	static toAgentCapabilities(
		raw: RawAgentCapabilities | undefined,
	): AgentCapabilities {
		const sessionCaps = raw?.sessionCapabilities;
		return {
			listsSessions: sessionCaps?.list !== undefined,
			restoresViaLoad: raw?.loadSession === true,
			restoresViaResume: sessionCaps?.resume !== undefined,
			forks: sessionCaps?.fork !== undefined,
			closesSessions: sessionCaps?.close !== undefined,
			deletesSessions: sessionCaps?.delete !== undefined,
			// ACP SDK 0.14.1 has no initialize-time model capability; this is
			// the single wire-point if that ever changes. See AgentCapabilities.
			reportsModels: false,
		};
	}

	/**
	 * Convert ACP InitializeResponse to domain InitializeResult.
	 */
	static toInitializeResult(
		// Unstable type: it also has `sessionCapabilities.fork`; the SDK passes
		// the response through as the agent sent it.
		initResult: acpUnstable.InitializeResponse,
		launch: {
			kiroEngine?: "v2" | "v3";
			command?: string;
			kiroEngineFallback?: "old-cli";
		},
	): InitializeResult {
		const promptCaps = initResult.agentCapabilities?.promptCapabilities;
		const mcpCaps = initResult.agentCapabilities?.mcpCapabilities;
		const sessionCaps = initResult.agentCapabilities?.sessionCapabilities;

		const agentCapabilities: RawAgentCapabilities = {
			loadSession: initResult.agentCapabilities?.loadSession ?? false,
			sessionCapabilities: sessionCaps
				? {
						resume: sessionCaps.resume ?? undefined,
						fork: sessionCaps.fork ?? undefined,
						list: sessionCaps.list ?? undefined,
						close: sessionCaps.close ?? undefined,
						// SDK: null means "not supported" (I259).
						delete: sessionCaps.delete ?? undefined,
						systemPrompt: sessionCaps.systemPrompt ?? undefined,
					}
				: undefined,
			mcpCapabilities: mcpCaps
				? {
						http: mcpCaps.http ?? false,
						sse: mcpCaps.sse ?? false,
					}
				: undefined,
			promptCapabilities: {
				image: promptCaps?.image ?? false,
				audio: promptCaps?.audio ?? false,
				embeddedContext: promptCaps?.embeddedContext ?? false,
			},
		};

		// Whether this process is kiro-cli, from the launch command (or a
		// pinned Kiro engine, which only kiro-cli has), never the agent id
		// (I247, I270).
		const kiroCli =
			launch.kiroEngine !== undefined ||
			(!!launch.command && isKiroCliCommand(launch.command));

		return {
			protocolVersion: initResult.protocolVersion,
			authMethods: initResult.authMethods || [],
			promptCapabilities: {
				image: promptCaps?.image ?? false,
				audio: promptCaps?.audio ?? false,
				embeddedContext: promptCaps?.embeddedContext ?? false,
			},
			agentCapabilities,
			capabilities: this.toAgentCapabilities(agentCapabilities),
			agentInfo: initResult.agentInfo
				? {
						name: initResult.agentInfo.name,
						title: initResult.agentInfo.title ?? undefined,
						version: initResult.agentInfo.version ?? undefined,
					}
				: undefined,
			// The engine comes from how WE launched the process, not from the
			// agent's reply: V3 sends no agentInfo (I235). Only a kiro-cli
			// process has one; any other agent has none (I250).
			kiroEngine:
				launch.kiroEngine === "v3" ? "v3" : kiroCli ? "v2" : undefined,
			kiroCli,
			// I302: only a V2 process can be a fallback.
			...(launch.kiroEngineFallback === "old-cli" && launch.kiroEngine === "v2"
				? { kiroEngineFallback: "old-cli" as const }
				: {}),
		};
	}
}
