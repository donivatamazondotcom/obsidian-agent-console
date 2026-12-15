# Basic Usage

## Opening the Chat Panel

You can open the Agent Console chat panel in two ways:

- **Ribbon Icon**: Click the robot icon in the left ribbon

<p align="center">
  <img src="/images/ribbon-icon.webp" alt="Ribbon Icon" class="inline-shot" width="240" />
</p>

- **Command Palette**: Open the command palette (`Cmd/Ctrl + P`) and search for **"Open chat"**

The chat panel opens in the right sidebar.

## Sending Messages

1. Type your message in the input field at the bottom
2. Press `Enter` or click the send button
3. Wait for the agent's response

<p align="center">
  <img src="/images/sending-messages.webp" alt="Sending Messages" />
</p>

### The composer's right-click menu

Right-click the message box for **Cut**, **Copy**, **Paste**, **Paste as plain text** and **Paste and send**. On macOS, a selection also gets **Look up**. On Windows and Linux, <kbd>Shift</kbd>+<kbd>F10</kbd> or the menu key also opens it while the message box has focus. The menu follows Obsidian's **Use native menus** setting.

**Paste and send** pastes the text on your clipboard where your cursor is and sends it in one step – like "paste and go" in a browser. It follows the same rules as pressing `Enter`: while the agent is replying, the message is [queued](/usage/queue-and-steering); with no tabs open, it starts a new chat. It pastes text only (use **Paste** for images and files). On macOS, right-clicking a word selects it, but Paste and send still inserts where your cursor was before the click, so the word isn't replaced.

Spelling suggestions don't appear in this menu. Misspelled words are still underlined.

## Sending Images and Files

You can attach images and files to your messages three ways:

1. **Attach button**: Click the paperclip just above the send button and pick files
2. **Paste**: Copy a file or image and paste (`Cmd/Ctrl + V`) in the input field
3. **Drag and Drop**: Drag files directly onto the input area

Attached files appear as thumbnails or file icons below the text area. Click the **×** to remove. See [Sending Images and Files](./sending-images.md) for the details.

<p align="center">
  <img src="/images/sending-images.webp" alt="Sending Images and Files" />
</p>

::: tip
Embedding images requires agent support. Non-image files are always sent as file path references.
:::

See [Sending Images and Files](/usage/sending-images) for more details.

## Reading Long Replies

While the agent writes, the chat follows the newest text. So when a long reply finishes, you're looking at its end. Two round buttons help you move around:

- **Up arrow at the top edge** – takes you to the start of the agent's final response. It shows once the agent is done and the start of that response is above the view. A short reply that fits on screen never shows it.
- **Down arrow at the bottom edge** – takes you back to the latest message.

When a reply mixes text and tool calls, the up arrow goes to the text that comes after the last tool call – the final answer, not the agent's first "Let me check" note.

You can also run **Jump to start of latest reply** from the command palette. It works anytime, even while the agent is still writing. To use it from the keyboard, bind a hotkey under **Settings → Hotkeys**. If you reach the up arrow with Tab and press Enter, focus moves to the reply, so Page Down keeps reading from there. If you reach the down arrow with Tab and press Enter or Space, or scroll to the bottom from it, focus moves to the message box so you can type your next message.

## Copying a Message

Hover over a message to show its copy button in the bottom-right corner, then click it. From the keyboard, press `Tab` to reach the button. It shows while it has focus, and `Enter` or `Space` copies the message's text.

## Switching Agents

To switch agents for the current view:

1. Click the **⋮** (ellipsis) menu in the chat header
2. Under **"Switch agent"**, select the agent you want to use

The chat header shows the chat's title, so you always know which chat you're in. After the title, in grey, it adds only what the composer below doesn't already show: the agent's name for agents without an agent picker (Claude Code, for example), and the model when there's no model picker. A connected Kiro CLI chat on the V3 engine shows just its title, because the composer's pickers already name its agent and model. A new chat is titled with the agent's name and the time until it gets a real title.

If the agent you chose couldn't load, the header adds its name struck through, followed by the agent running instead – for example **~~Research~~ kiro_default**. This warning is the last thing to be cut when space is short; hover the header to read it in full.

Hover the header to see the chat's full title and what the tab is running: agent, engine, model, effort, mode and folder, each when it applies.

<p align="center">
  <img src="/images/kiro-v3-header-fallback.webp" alt="Chat header with the chosen agent name struck through, followed by the agent that is running instead" />
</p>

This is a one-time change for that view only.

<p align="center">
  <img src="/images/switch-agent.webp" alt="Switch agent menu" />
</p>

::: tip
To change the default agent for new chat views, go to **Settings → Agent Console → Default agent**.

<img src="/images/switch-default-agent.webp" alt="Default agent setting" />
:::

## Multiple Chat Views

You can open multiple chat views to run independent conversations simultaneously. Each view has its own agent process and session.

See [Tabbed Sessions](/usage/tabbed-sessions) for details on:
- Opening multiple views
- Broadcast commands
- Focus navigation

## Changing Models and Modes

Below the input field, you'll find dropdowns to:

- **Change Model**: Switch between different AI models (e.g., Sonnet, Haiku for Claude)
- **Change Mode**: Switch agent modes (e.g., Plan Mode)

::: tip
Available models and modes depend on the active agent.
:::

## Starting a New Chat

Click the **+** button in the tab bar to open a new tab with a fresh conversation, or run **New chat** from the command palette. The previous chat can optionally be exported (see Settings).

## Reloading a Session

The header **↻ Reload** button reloads the current session under a fresh agent process — the agent restarts and its MCP servers reload, mirroring a browser's refresh. Shift-click to **Restart** with a fresh, empty session instead. See [Reloading a session](/usage/reload-session) for Reload vs. Restart.

## Stopping Generation

If the agent is generating a response and you want to stop it, click the **Stop** button that appears during generation.

## Reduced Motion

Want a calmer interface? Agent Console follows your system's reduced-motion setting.

Turn it on and three things stop moving: the spinning tab icon, the dots that show the agent is working, and the reload spinner. You can still tell when the agent is busy. The dots simply hold steady in the accent color instead of pulsing.

Where the setting lives:

- **macOS** — System Settings → Accessibility → Display → Reduce motion. Newer versions list it under Accessibility → Motion.
- **Windows** — Settings → Accessibility → Visual effects → Animation effects.
- **Linux** — your desktop environment's animation setting.
