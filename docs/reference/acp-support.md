# ACP Protocol Support

This page documents which Agent Client Protocol (ACP) features are supported by this plugin.

## What is ACP?

The [Agent Client Protocol (ACP)](https://agentclientprotocol.com/) is an open standard for communication between AI agents and client applications. It defines how clients send prompts, receive responses, handle permissions, and manage sessions.

Agent Console implements ACP as a **client**, communicating with ACP-compatible agents like Kiro CLI, Claude Code, and Codex.

## Methods

### Client → Agent

Methods the plugin can call on agents.

| Method | Status | Notes |
|--------|--------|-------|
| `initialize` | ✅ Supported | |
| `authenticate` | ✅ Supported | |
| `session/new` | ✅ Supported | Sends the Obsidian system prompt as `systemPrompt` (mode `append`) to agents that advertise `sessionCapabilities.systemPrompt` (Claude Code today); retried once without it if the agent refuses |
| `session/prompt` | ✅ Supported | |
| `session/cancel` | ✅ Supported | |
| `session/set_mode` | ✅ Supported | |
| `session/load` | ✅ Supported | Resends the `systemPrompt` the session was created with |
| `session/set_model` | ✅ Supported | Not in the ACP schema; sent raw to agents that report legacy models (Kiro CLI V2) |
| `session/list` | ✅ Supported | |
| `session/resume` | ✅ Supported | Resends the `systemPrompt` the session was created with |
| `session/fork` | ✅ Supported | Unstable API; carries the source session's `systemPrompt` |
| `session/set_config_option` | ✅ Supported | |

::: tip
Methods marked "Unstable API" may change in future ACP versions.
:::

::: info
Update kinds outside the stable ACP schema (for example `prompt_suggestions_update`) are ignored. An incoming message over 32 MiB closes the connection; the chat shows why.
:::

### Agent → Client (Notifications)

Session updates the plugin can receive from agents via `session/update`.

| Update Type | Status | Notes |
|-------------|--------|-------|
| `agent_message_chunk` | ✅ Supported | Text only |
| `agent_thought_chunk` | ✅ Supported | Text only |
| `user_message_chunk` | ✅ Supported | Text only; used for session history replay |
| `tool_call` | ✅ Supported | |
| `tool_call_update` | ✅ Supported | |
| `plan` | ✅ Supported | |
| `available_commands_update` | ✅ Supported | |
| `current_mode_update` | ✅ Supported | |
| `session_info_update` | ✅ Supported | |
| `usage_update` | ✅ Supported | Context window usage |
| `config_option_update` | ✅ Supported | |

### Agent → Client (Requests)

Requests agents can make to the plugin.

| Method | Status | Notes |
|--------|--------|-------|
| `session/request_permission` | ✅ Supported | |
| `terminal/create` | ✅ Supported | |
| `terminal/output` | ✅ Supported | |
| `terminal/wait_for_exit` | ✅ Supported | |
| `terminal/kill` | ✅ Supported | |
| `terminal/release` | ✅ Supported | |
| `fs/read_text_file` | — | Agents use their own Read tools |
| `fs/write_text_file` | — | Agents use their own Write tools |

## Content Types

### Prompt Content (Client → Agent)

Content types the plugin can send in `session/prompt`.

| Type | Status | Notes |
|------|--------|-------|
| `text` | ✅ Supported | |
| `image` | ✅ Supported | Requires agent support |
| `audio` | ❌ Not supported | |
| `resource_link` | ✅ Supported | File attachments |
| `resource` | ✅ Supported | Embedded context; requires agent support |

### Tool Call Content (Agent → Client)

Content types the plugin can display in tool calls.

| Type | Status | Notes |
|------|--------|-------|
| `diff` | ✅ Supported | |
| `terminal` | ✅ Supported | |
| `content` | ✅ Supported | Text, images (PNG, JPEG, GIF, WebP), audio, resource links and embedded resources, shown in the expanded tool call. Text shows as plain text. Links to vault notes open the note; web links open in your browser. Nothing is downloaded. Images and audio over 2 MB, or past 10 MB per chat, aren’t kept in saved chat history |

## Client Capabilities

Capabilities advertised to agents during initialization.

| Capability | Value |
|------------|-------|
| `fs.readTextFile` | `false` |
| `fs.writeTextFile` | `false` |
| `terminal` | `true` |

::: info
The plugin does not implement filesystem operations (`fs/read_text_file`, `fs/write_text_file`). Agents handle file operations through their own tools.
:::

## See Also

- [Agent Client Protocol Specification](https://agentclientprotocol.com/)
- [ACP Schema Reference](https://agentclientprotocol.com/protocol/schema)
