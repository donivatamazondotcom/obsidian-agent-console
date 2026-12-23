# Compared with Agent Client and Claudian

Agent Console started as a fork of [Agent Client](https://github.com/RAIT-09/obsidian-agent-client), and it keeps most of what Agent Client does. Run **Import settings from another agent plugin** ([Importing settings](/usage/importing-settings)) to bring your agent definitions, defaults, and (usually) API keys over in one click.

## Kept from Agent Client

Named the way Agent Client names them:

* **Note Mentions** – type `@` or `[[` to add a note to the chat ([Note Mentions](/usage/mentions))
* **Obsidian-Ready Answers** – agents are told to write wikilinks, LaTeX math, and tables that render ([Obsidian system prompt](/usage/obsidian-context))
* **MCP & Skills** – the MCP servers and skills your agent already has keep working ([MCP Tools](/usage/mcp-tools))
* **Slash Commands** – your agent’s `/` commands, with argument hints ([Slash Commands](/usage/slash-commands))
* **Images & Files** – paste them, drag and drop them, or use the attach button ([Sending Images and Files](/usage/sending-images))
* **Modes, Models & Config** – switch mid-chat, with a context-usage indicator ([Mode Selection](/usage/mode-selection), [Model Selection](/usage/model-selection))
* **Visible Edits** – file edits show as diffs in the chat, with changed words highlighted on one-line changes ([Editing](/usage/editing))
* **Permission Prompts** – Allow or Reject each action from the chat or a hotkey; auto-allow (for agents without their own permission mode) is off by default ([Editing](/usage/editing#auto-allow-permissions))
* **Session History** – resume or fork past chats, and search what was said ([Session History](/usage/session-history))
* **Chat Export** – save a chat as a Markdown note with frontmatter, by hand or automatically ([Chat Export](/usage/chat-export))
* **Terminal Integration** – commands the agent runs show in the chat with their output
* **WSL Mode** – run agents inside WSL on Windows ([Agent Setup](/agent-setup/#wsl-mode-windows))
* **Broadcast** – copy one prompt to every open chat and send it to all of them ([Commands & Hotkeys](/usage/commands#broadcast-commands))
* **New chat in directory** – start a chat in any folder, not just your vault ([Working Directory](/usage/working-directory))

Not carried over: Floating Chat windows, chats in the editor area, live chats embedded in a note, prompt buttons in a note (prompt links cover part of this), the Session Manager view, and Wikilink Context (listing the links inside a mentioned note for the agent).

## Feature comparison

Agent Console beside Agent Client and Claudian, checked against each project’s code and docs on 2026-12-19 (Agent Client 0.13.3, Claudian 2.3.61). “Not found” means neither the README nor the code shows it.

| Capability | Agent Console | Agent Client | Claudian |
|---|---|---|---|
| Kiro CLI built in | Yes, V3 engine by default (V2 too) | Yes | No |
| Built-in agents | 6 | 11 | 7 |
| Add any ACP agent yourself | Yes | Yes | No |
| Tab strip inside one chat view | Yes | No (each chat is its own Obsidian tab, in a sidebar or the editor) | Yes |
| Chats in the editor area | No setting for it (opens in the left or right sidebar) | Yes | Yes |
| Floating chat windows | No | Yes | Not as a window (Zen Mode’s composer can float over notes) |
| Live chat embedded in a note | No | Yes (`agent` code block) | No |
| Send one prompt to every chat | Yes (Broadcast) | Yes (Broadcast) | Not found |
| Saved prompts | Chips, `!` search, and `obsidian://` links | Buttons in a note | `/` and `$` templates |
| `@` mentions | Notes | Notes | Files, folders, and sessions |
| Links inside a mentioned note listed for the agent up front | No | Yes | Not found |
| Images in the chat | Yes | Yes | Yes |
| Inline edit in a note | No | No | Yes |
| Interactive widgets in the chat | Choice buttons | No | Yes (charts, calculators) |
| Search past chats | By title and by what was said | By title | Yes |
| Chats that start and message other chats | Kiro CLI (V3 engine) helper sessions | No | Any provider |
| Watch or open each helper or sub-agent from its chat, and stop it where the agent allows | Kiro CLI helper sessions, Claude Code and Codex sub-agents (Helpers list) | No | Not found in its README |
| Projects with shared instructions and memory | No | No | Yes |
| Side chat | No | No | Yes |
| Compact composer when the sidebar is collapsed | No | No | Yes (Zen Mode) |
| Other plugins can send prompts | `obsidian://` links | Not found | Yes (experimental API) |
| Export a chat to a note | Yes | Yes | Not found |
| WSL mode | Yes | Yes | Yes |
| Import settings from Agent Client | Yes | – | No |

**Looking for a session manager?** Agent Console’s tab list does that job: open it from the `˅` chevron at the top of the tabs or the **Show tab list** command. It lists every tab in that chat view with its status icon and last activity, filters as you type (name, title, folder, or agent), and sorts by activity, tab order, status, or title. Past chats live in [Session History](/usage/session-history), which also searches what was said. See [Find any tab](/usage/tabbed-sessions#find-any-tab). Unlike the session managers in Agent Client and Claudian, the tab list opens when you need it instead of staying open as a pane, and it has none of Claudian’s pin, archive, or mark-unread actions.
