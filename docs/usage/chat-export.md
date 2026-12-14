# Chat Export

Save your conversations with AI agents for future reference.

## Manual Export

Click the **export button** in the chat header to export the current conversation.

<p align="center">
  <img src="/images/export.webp" alt="Export button in chat header" class="inline-shot" width="460" />
</p>

## Export Settings

Configure export options in **Settings → Agent Console → Export**:

| Setting | Description |
|---------|-------------|
| **Export folder** | Folder where chat exports will be saved (default: `Agent Console`) |
| **Filename** | Template for filenames. Use `{date}` and `{time}` as placeholders |
| **Frontmatter tag** | Tag added to exported notes (default: `agent-console`). Supports nested tags like `projects/agent-console` |
| **Auto-export on new chat** | Automatically export when starting a new chat |
| **Auto-export on close chat** | Automatically export when closing the chat view |
| **Open note after export** | Automatically open the exported note |
| **Include images** | Save images attached in messages (default: enabled) |
| **Image location** | Where to save images: Obsidian's attachment folder, custom folder, or embed as Base64 |
| **Custom image folder** | Folder path for images when using custom location |

## Export Format

Chats are exported as Markdown files with YAML frontmatter:

```markdown
---
created: 2025-12-13T00:31:12
agentDisplayName: Claude Code
agentId: claude-agent-acp
session_id: f95b4847-cb9c-441a-9f0b-08eb243ff5dd
chat_id: 2b7e41d0-9c3a-4f56-8e1b-6d0a7c5e9f12
tags: [agent-console]  # Customizable in settings
---

# Claude Code

## 0:31:12 - User

@[[Agent Console Plugin]]
Summarize this, please.


---

## 0:31:16 - Assistant

### 🔧 Read File

**Locations**: `/Users/rait09/Documents/dev_vault/Agent Console Plugin.md:0`

**Status**: completed

## Summary: Agent Console Plugin for Obsidian

This is an Obsidian plugin that integrates AI coding agents (Claude Code, Codex, Gemini CLI) directly into your vault.
...
```

`session_id` is the agent's session. `chat_id` is the chat's own ID, the same one its [chat link](./chat-links) uses. It stays the same when the chat moves to a new agent session, so exporting the chat again updates the same note. A chat whose first reply isn't saved yet has no `chat_id`; the next export adds it.

## What Gets Exported

- **Messages**: Full conversation history with timestamps
- **Images**: Attached images (saved as files or embedded, based on settings)
- **Tool calls**: Tool name, locations, status, and diffs. A tool call that was still open when its reply ended exports as `stopped` (you stopped the reply) or `open at turn end`
- **Thinking**: Agent's reasoning (as collapsible callouts)
- **Plans**: Task plans with status indicators
- **Note mentions**: Auto-mention and manual mentions in `@[[note]]` format
- **Rows Agent Console writes**: notes such as **Kiro started a turn**, and messages from other sessions, export as `## ‹time› - System` sections. A message from another session starts with `Message from ‹sender›`

## Use Cases

- **Documentation**: Keep records of conversations and decisions
- **Learning**: Review agent explanations later
- **Sharing**: Share solutions with others
- **Debugging**: Reference what the agent did for troubleshooting
